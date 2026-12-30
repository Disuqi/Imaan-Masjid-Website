"use server"
import { GoogleGenAI } from "@google/genai";
import { createAdminSupabaseClient } from "@/lib/supabase";
import { TimetableRow } from "@/lib/utils/timetable";
import { DEVELOPER_EMAIL } from "@/app/constants";
import { checkUploadSize, timetableImageType } from "@/lib/utils/upload";
import { describeCause, FallbackOutcome, generateWithFallback } from "@/lib/utils/gemini";

/**
 * Explains why every model failed, in terms the admin can act on.
 *
 * A daily allowance and a per-minute burst both arrive as 429s but need
 * opposite advice, so they are told apart rather than sharing one message.
 */
function describeAllFailed(outcome: FallbackOutcome) : string
{
    const { failures = [], quota, ranOutOfTime, seconds } = outcome;
    const contact = `Contact the developer at ${DEVELOPER_EMAIL}`;

    if(failures.length == 0)
        return `The timetable could not be converted. ${contact}.`;

    if(failures.every((failure) => failure.status == 429))
    {
        const allowance = quota?.quotaValue != null ? ` (${quota.quotaValue} requests per model)` : "";

        if(quota?.perDay)
        {
            // Deliberately no "try again in N seconds" here: RetryInfo suggests
            // one even for a daily quota, and following it just fails again.
            return `The daily quota for the conversion service has run out on all ${failures.length} models${allowance}. `
                + `It resets at midnight US Pacific time. Upload the timetable as a CSV instead, or try again tomorrow. ${contact} to raise the limit.`;
        }

        return `The conversion service stayed rate limited on all ${failures.length} models${allowance}. Please try again in a few minutes, `
            + `or upload the timetable as a CSV instead. ${contact} if it keeps happening.`;
    }

    // Kept trying for most of the budget, so "try again later" is honest.
    const minutes = seconds >= 90 ? `${Math.round(seconds / 60)} minutes` : `${seconds} seconds`;
    const how = ranOutOfTime ? `kept refusing or timing out for ${minutes}` : `all failed to respond`;
    return `Google's conversion service is too busy right now — all ${failures.length} models ${how}. `
        + `Please try again in a few minutes, or upload the timetable as a CSV instead. ${contact} if it keeps happening.`;
}

async function toBase64(file: File) : Promise<string>
{
    return Buffer.from(await file.arrayBuffer()).toString("base64");
}

export type TimetableConversion =
{
    error?: string,
    year?: number,
    /** Zero-based, matching Date. */
    month?: number,
    rows?: TimetableRow[]
}

const TIME = { type: "string", description: "The time exactly as printed on the timetable, as HH:MM with a leading zero. Do not convert between 12- and 24-hour. Empty string if the cell is blank." };

const RESPONSE_SCHEMA = {
    type: "object",
    properties: {
        month: { type: "integer", description: "Calendar month the timetable covers, 1 for January through 12 for December." },
        year: { type: "integer", description: "Four-digit year the timetable covers." },
        days: {
            type: "array",
            description: "One entry per day listed in the timetable, in date order.",
            items: {
                type: "object",
                properties: {
                    day: { type: "integer", description: "Gregorian day of the month as a bare number, 1-31. Never include a month name." },
                    hijri: { type: "integer", description: "Hijri (Islamic) day of the month, 1-30. Use 0 only if the timetable genuinely has no Hijri column." },
                    fajr_adhan: TIME,
                    fajr_iqama: TIME,
                    sunrise: TIME,
                    dhuhr_adhan: TIME,
                    dhuhr_iqama: TIME,
                    asr_adhan: TIME,
                    asr_iqama: TIME,
                    mughrib_adhan: TIME,
                    isha_adhan: TIME,
                    isha_iqama: TIME
                },
                required: ["day", "fajr_adhan", "fajr_iqama", "sunrise", "dhuhr_adhan",
                           "dhuhr_iqama", "asr_adhan", "asr_iqama", "mughrib_adhan",
                           "isha_adhan", "isha_iqama"]
            }
        }
    },
    required: ["month", "year", "days"]
};

const SYSTEM_INSTRUCTION = `You transcribe mosque prayer timetables into structured data.

Reading the table's columns:
- Only the main timetable grid matters. Ignore everything outside it: titles,
  logos, mosque name and address, footers, page numbers, announcements and any
  notes printed around the table.
- The first column is the Gregorian day of the month. Its cells sometimes carry
  a month suffix, for example "01-Sep" instead of "01" — report only the day
  number, 1 for "01-Sep". That suffix is still a reliable indicator of which
  month the timetable covers.
- A column of weekday names ("Mon", "Tue", "Wed", ...) is labelling only. Never
  transcribe it, and never let it shift the other columns: it is not the Hijri
  date and not a prayer time.
- The Hijri (Islamic) date is its own column of numbers, typically just after
  the weekday names. That number is the "hijri" field.
- Every remaining column is a prayer time.

Rules:
- Read every day row in the table. Do not skip, summarise or invent rows.
- Transcribe times exactly as printed. Never estimate, interpolate or "correct" a time.
- Copy the clock as printed — do NOT convert between 12- and 24-hour, and do not
  add am/pm. Mosque timetables print afternoon prayers on a 12-hour clock, so a
  Dhuhr of "1:15" must come back as "01:15", NOT "13:15". Only pad to two digits.
- "Adhan"/"Begins"/"Start" is the adhan column. "Iqama"/"Jama'ah"/"Congregation" is the iqama column.
- Maghrib usually has only one time; use it as the adhan.
- If a cell is genuinely blank, return an empty string rather than guessing.
- The month and year come from the timetable's own heading.`;

/**
 * Converts an uploaded prayer timetable (a PDF, or images of one) into
 * structured rows using Gemini.
 *
 * The result is deliberately NOT written to the database here: the caller shows
 * it for review first, because a single misread iqama time would otherwise be
 * published to the whole congregation silently.
 */
export async function convertTimetablePdf(formData: FormData) : Promise<TimetableConversion>
{
    // A Server Action that throws reaches the browser as Next's generic
    // "unexpected response from the server", which tells the admin nothing. This
    // action therefore always resolves with a message it chose itself.
    try
    {
        return await convertTimetable(formData);
    }
    catch (error)
    {
        const detail = describeCause(error);
        console.error("Unhandled failure while converting the timetable: " + detail);
        return { error: `The timetable could not be converted: ${detail}` };
    }
}

async function convertTimetable(formData: FormData) : Promise<TimetableConversion>
{
    // Gated like any other admin action — this spends API quota.
    const supabase = await createAdminSupabaseClient();
    if(supabase == null)
        return { error: "You need to be signed in to convert a timetable" };

    const apiKey = process.env.GEMINI_API_KEY;
    if(apiKey == null || apiKey == "")
        return { error: "No Gemini API key configured. Add GEMINI_API_KEY to .env.local." };

    // Either the original PDF, or images: the pages the browser rasterised from
    // a PDF, or a photo or screenshot of the timetable uploaded as-is.
    const pdf = formData.get("timetable") as File;
    const pageImages = formData.getAll("pages").filter((page): page is File => page instanceof File);

    const content = [];
    if(pageImages.length > 0)
    {
        for(const page of pageImages)
        {
            const sizeError = checkUploadSize(page);
            if(sizeError != null)
                return { error: sizeError };

            const mimeType = timetableImageType(page);
            if(mimeType == null)
                return { error: `${page.name} is not an image that can be read. Use a PNG, JPEG, WebP or HEIC image, a PDF, or a CSV.` };

            content.push({
                type: "image" as const,
                data: await toBase64(page),
                mime_type: mimeType,
                // A timetable is a dense grid of small digits, so detail matters
                // more here than token cost.
                // "high" rather than "ultra_high": on a real 2200px timetable it gave
                // the same transcription and was faster.
                resolution: "high" as const
            });
        }
    }
    else
    {
        const sizeError = checkUploadSize(pdf);
        if(sizeError != null)
            return { error: sizeError };

        content.push({
            type: "document" as const,
            data: await toBase64(pdf),
            mime_type: "application/pdf" as const
        });
    }

    const ai = new GoogleGenAI({ apiKey });
    const outcome = await generateWithFallback("the timetable", async (model, timeoutMs) =>
    {
        const interaction = await ai.interactions.create({
            model: model,
            system_instruction: SYSTEM_INSTRUCTION,
            input: [
                { type: "text", text: "Transcribe every day of this prayer timetable." },
                ...content
            ],
            response_format: {
                type: "text",
                mime_type: "application/json",
                schema: RESPONSE_SCHEMA
            },
            // Transcription needs little reasoning; default thinking added
            // ~8s to a real read with no change in the result.
            generation_config: { thinking_level: "low" }
        }, {
            // Retries are disabled deliberately. The SDK retries by re-sending
            // the same Request, whose body has already been consumed, so the
            // retry fails with "TypeError: unusable" and hides whatever the
            // first attempt actually returned (a quota or validation error).
            // generateWithFallback does the retrying instead.
            retries: { strategy: "none" },
            timeout_ms: timeoutMs
        });
        // Never undefined: undefined is how generateWithFallback says no model answered.
        return interaction.output_text ?? "";
    });

    if(outcome.permanentError != null)
        return { error: `The timetable could not be read: ${outcome.permanentError}` };

    if(outcome.text === undefined)
        return { error: describeAllFailed(outcome) };

    const outputText = outcome.text;
    if(outputText == null || outputText.trim() == "")
        return { error: "The model returned nothing — try again, or check the timetable is readable" };

    let parsed: { month?: number, year?: number, days?: TimetableRow[] };
    try
    {
        parsed = JSON.parse(outputText);
    }
    catch
    {
        console.error("Timetable conversion returned invalid JSON: " + outputText.slice(0, 500));
        return { error: "The model's response could not be read — please try again" };
    }

    const month = Number(parsed.month);
    const year = Number(parsed.year);
    if(!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100)
        return { error: "Could not work out which month and year the timetable covers" };

    if(!Array.isArray(parsed.days) || parsed.days.length == 0)
        return { error: "No day rows were found in the timetable" };

    return {
        year: year,
        // Zero-based from here on, to match Date and the CSV path.
        month: month - 1,
        rows: parsed.days
    };
}
