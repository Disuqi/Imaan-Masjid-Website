// Server-only: model fallback, retries and error reading for Gemini calls.
// Kept out of the "use server" action file, which may only export async
// functions, and free of anything timetable-specific.

// Every model here is on the free tier, accepts images, and transcribed a
// 29-day test timetable (clean scan and a tilted, blurred phone photo) with all
// 319 cells right in December 2026. Ordered by speed, since accuracy was equal:
//   3.5 Flash-Lite ~13s · Helium 47-83s · 4 Hydrogen ~77s · 3.1 Flash-Lite ~14s
// Each sits on separate capacity, so one being overloaded (503 "high demand")
// rarely means the next is. 3.1 Flash-Lite is last: it slipped one row on the
// photo, and Google retires it on 7 May 2027.
// Avoid gemini-3.7-flash (now silently routes to 3.8 Flash) and 3.8 Flash itself
// (refused every request in testing). Check `ai.models.list()` and Google's
// deprecations page when updating: retired models answer 404.
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-helium", "gemini-4-hydrogen", "gemini-3.1-flash-lite"];

/**
 * Statuses worth trying another model for. Deliberately excludes 400 (the
 * request itself is wrong) and 401/403 (the key is wrong) — those fail
 * identically on every model, so retrying only burns quota and time. 404 is
 * included because it means this key cannot reach that particular model.
 */
const TRANSIENT_STATUSES = new Set([404, 408, 409, 425, 429, 500, 502, 503, 504]);

/**
 * Total time all model attempts may take.
 *
 * Sized from real runs, not mocks: a successful one-page read took 12-83s
 * depending on the model, and an overloaded model can spend ~45s before
 * answering 503, though usually it refuses within seconds. Kept below the
 * 300s maxDuration in src/app/admin/layout.tsx so the action still answers,
 * rather than being killed with no body, if every model fails.
 */
const TOTAL_BUDGET_MS = 240000;

/**
 * Long enough for the slowest model to succeed: Helium and 4 Hydrogen took up
 * to 83s on a real timetable, so a 60s cut-off would have thrown those away.
 */
const ATTEMPT_TIMEOUT_MS = 100000;

/** Below this there is not enough time left for an attempt to be worth starting. */
const MIN_ATTEMPT_MS = 15000;

/**
 * Pauses between rounds once every model has refused. Overload refusals can be
 * fast: in December 2026 all three models answered 503 within 6s, and giving up
 * then threw away almost the whole budget. Demand spikes pass in seconds to
 * minutes, so going round again after a short wait often succeeds.
 */
const ROUND_DELAYS_MS = [5000, 10000, 20000];

/**
 * The models to try, in order. GEMINI_MODEL, when set, is preferred but still
 * falls back to the rest.
 */
function modelChain() : string[]
{
    const preferred = process.env.GEMINI_MODEL?.trim();
    const chain = preferred ? [preferred, ...FALLBACK_MODELS] : FALLBACK_MODELS;
    return Array.from(new Set(chain));
}

function statusOf(error: unknown) : number
{
    const status = typeof error == "object" && error != null ? (error as {status?: number}).status : undefined;
    return typeof status == "number" ? status : null;
}

function isTransient(error: unknown) : boolean
{
    const status = statusOf(error);

    // No status at all means the request never got a reply (connection reset,
    // timeout), which is worth another attempt.
    if(status == null)
        return true;

    return TRANSIENT_STATUSES.has(status);
}

export type QuotaFailure =
{
    /** True when the exhausted quota is a per-day one. */
    perDay: boolean,
    /** The quota's own id, e.g. GenerateRequestsPerDayPerProjectPerModel-FreeTier. */
    quotaId: string,
    /** The allowance that was used up, when the API reports it. */
    quotaValue: string,
    /** google.rpc.RetryInfo, in seconds. */
    retrySeconds: number
};

/**
 * Reads the structured quota details Google attaches to a 429.
 *
 * The prose message is not enough to act on: it carries a RetryInfo delay even
 * for a per-day quota, where waiting that long changes nothing. The quota id in
 * the QuotaFailure detail is what distinguishes "wait a minute" from "wait until
 * the daily allowance resets".
 */
function readQuotaFailure(error: unknown) : QuotaFailure
{
    const body = typeof error == "object" && error != null ? (error as {body?: unknown}).body : null;
    if(body == null)
        return null;

    let parsed: unknown;
    try
    {
        parsed = typeof body == "string" ? JSON.parse(body) : body;
    }
    catch
    {
        return null;
    }

    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    const details = (first as {error?: {details?: unknown[]}})?.error?.details;
    if(!Array.isArray(details))
        return null;

    const quota = details.find((d) => typeof (d as {"@type"?: string})?.["@type"] == "string"
        && (d as {"@type": string})["@type"].endsWith("QuotaFailure")) as
        {violations?: {quotaId?: string, quotaValue?: string}[]};
    const retry = details.find((d) => typeof (d as {"@type"?: string})?.["@type"] == "string"
        && (d as {"@type": string})["@type"].endsWith("RetryInfo")) as {retryDelay?: string};

    const violation = quota?.violations?.[0];
    const quotaId = violation?.quotaId ?? null;
    const retrySeconds = retry?.retryDelay != null ? parseFloat(String(retry.retryDelay).replace(/s$/, "")) : null;

    if(quotaId == null && retrySeconds == null)
        return null;

    return {
        // Per-model daily allowances are the ones that cannot be waited out.
        perDay: quotaId != null && /perday/i.test(quotaId),
        quotaId: quotaId,
        quotaValue: violation?.quotaValue ?? null,
        retrySeconds: isNaN(retrySeconds) ? null : retrySeconds
    };
}

/**
 * Extracts something actionable from a failed SDK call.
 *
 * The SDK's own `message` is unhelpful ("400 API error occurred: {httpMeta…}"),
 * but it hangs the raw response body on `.body`, and that holds the real reason
 * — "API key not valid", a quota message, a rejected schema. `rawResponse`
 * cannot be re-read (the SDK has already consumed it), so `.body` is the only
 * place to look.
 */
export function describeCause(error: unknown) : string
{
    const apiMessage = readApiMessage(error);
    const status = statusOf(error);

    if(apiMessage != null)
        return status != null ? `${apiMessage} (HTTP ${status})` : apiMessage;

    return describeErrorChain(error);
}

/** Pulls `error.error.message` out of the API's JSON error body. */
function readApiMessage(error: unknown) : string
{
    if(typeof error != "object" || error == null)
        return null;

    const body = (error as {body?: unknown}).body;
    if(body == null)
        return null;

    let parsed: unknown = body;
    if(typeof body == "string")
    {
        try
        {
            parsed = JSON.parse(body);
        }
        catch
        {
            // Not JSON — a truncated or HTML error page is still better than nothing.
            return body.trim().slice(0, 300) || null;
        }
    }

    // The API returns either an object or a single-element array.
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    const message = (first as {error?: {message?: string, status?: string}})?.error?.message;
    if(typeof message != "string" || message.trim() == "")
        return null;

    const apiStatus = (first as {error?: {status?: string}})?.error?.status;
    return apiStatus != null ? `${message} [${apiStatus}]` : message;
}

function describeErrorChain(error: unknown) : string
{
    const seen = new Set<unknown>();
    const messages: string[] = [];
    let current: unknown = error;

    while(current != null && !seen.has(current) && messages.length < 4)
    {
        seen.add(current);

        if(current instanceof Error)
        {
            const status = (current as {status?: number}).status;
            messages.push(status != null ? `${current.message} (HTTP ${status})` : current.message);
            current = current.cause;
        }
        else
        {
            messages.push(String(current));
            break;
        }
    }

    const detail = messages.filter((m) => m != null && m.trim() != "").join(" — caused by: ");
    return detail == "" ? "unknown error" : detail;
}

export type ModelFailure = { model: string, detail: string, status: number };

export type FallbackOutcome =
{
    /** The model's reply, when one answered. */
    text?: string,
    /** Set when the failure would repeat on every model, so nothing more was tried. */
    permanentError?: string,
    /** When every attempt failed: each model's most recent failure. */
    failures?: ModelFailure[],
    quota?: QuotaFailure,
    /** True when attempts stopped because the time budget ran out. */
    ranOutOfTime?: boolean,
    /** How long was spent before giving up. */
    seconds?: number
};

/**
 * Runs `call` against each model in turn until one answers, going round the
 * chain again after a pause while time remains.
 *
 * Never throws: every outcome, including a permanent error, comes back as a
 * value for the caller to word for its own users.
 */
export async function generateWithFallback(
    label: string,
    call: (model: string, timeoutMs: number) => Promise<string>) : Promise<FallbackOutcome>
{
    const startedAt = Date.now();
    const remaining = () => TOTAL_BUDGET_MS - (Date.now() - startedAt);
    const latest = new Map<string, ModelFailure>();
    let models = modelChain();
    let quota: QuotaFailure = null;
    let attempts = 0;

    const giveUp = (ranOutOfTime: boolean) : FallbackOutcome =>
    {
        const failures = Array.from(latest.values());
        const seconds = Math.round((Date.now() - startedAt) / 1000);
        console.error(`Gave up on ${label} after ${attempts} attempt(s) in ${seconds}s: `
            + failures.map((f) => `${f.model} (HTTP ${f.status})`).join(", ")
            + (quota != null ? ` | quota ${quota.quotaId} (${quota.quotaValue ?? "?"}), perDay=${quota.perDay}` : "")
            + (ranOutOfTime ? " | out of time" : ""));
        return { failures, quota, ranOutOfTime, seconds };
    };

    for(let round = 0; ; round++)
    {
        for(const model of models)
        {
            const left = remaining();
            if(left < MIN_ATTEMPT_MS)
                return giveUp(true);

            attempts++;
            const timeout = Math.min(ATTEMPT_TIMEOUT_MS, left);
            console.log(`Reading ${label} with ${model} (round ${round + 1}, attempt ${attempts}, ${Math.round(timeout / 1000)}s allowed)…`);
            try
            {
                const text = await call(model, timeout);
                if(attempts > 1)
                    console.warn(`Read ${label} with ${model} after ${attempts - 1} failed attempt(s).`);
                return { text };
            }
            catch (error)
            {
                const detail = describeCause(error);
                const status = statusOf(error);
                latest.set(model, { model, detail, status });
                console.error(`Failed to read ${label} with ${model}. Error: ${detail}`);

                if(status == 429)
                    quota = readQuotaFailure(error) ?? quota;

                // A permanent problem fails the same way on every model, so stop and
                // report it rather than working through the list.
                if(!isTransient(error))
                    return { permanentError: detail };
            }
        }

        // Every model refused this round. A 404 model is unreachable for this
        // key and will not become reachable by waiting.
        models = models.filter((model) => latest.get(model)?.status != 404);
        if(models.length == 0)
            return giveUp(false);

        const failures = models.map((model) => latest.get(model));
        const allRateLimited = failures.every((f) => f.status == 429);

        // A spent daily allowance resets at midnight Pacific: no wait helps.
        if(allRateLimited && quota?.perDay)
            return giveUp(false);

        // A per-minute limit says how long to wait; anything else backs off.
        const delay = allRateLimited && quota?.retrySeconds != null
            ? Math.max(5000, quota.retrySeconds * 1000)
            : ROUND_DELAYS_MS[Math.min(round, ROUND_DELAYS_MS.length - 1)];

        if(remaining() - delay < MIN_ATTEMPT_MS)
            return giveUp(true);

        console.warn(`Every model refused ${label}; trying again in ${Math.round(delay / 1000)}s.`);
        await new Promise((resolve) => setTimeout(resolve, delay));
    }
}
