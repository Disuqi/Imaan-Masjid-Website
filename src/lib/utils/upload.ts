/**
 * Shared upload ceiling for both PDFs and event images.
 *
 * This is the ceiling for what may be *sent*. Files are compressed on the client
 * first (see compress.ts), so reaching it should be rare.
 *
 * Server Actions cap the request body at 1MB by default, which is what produced
 * "Body exceeded 1 MB limit" (HTTP 413). The cap is raised in next.config.js via
 * experimental.serverActions.bodySizeLimit, which must stay comfortably ABOVE
 * this number: the limit applies to the raw HTTP body, so multipart boundaries
 * and part headers count towards it as well as the file itself.
 */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Image formats a timetable photo or screenshot may be uploaded as: the ones
 * Gemini reads directly. HEIC/HEIF matter because that is what iPhones save by
 * default, and most browsers cannot decode them to re-encode, so they reach the
 * server unchanged.
 */
export const TIMETABLE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];

const TIMETABLE_IMAGE_EXTENSIONS: { [extension: string]: string } = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic", heif: "image/heif"
};

/** For a file input's accept attribute. Extensions too, since some browsers leave HEIC's type blank. */
export const TIMETABLE_IMAGE_ACCEPT = [...TIMETABLE_IMAGE_TYPES, ...Object.keys(TIMETABLE_IMAGE_EXTENSIONS).map((e) => "." + e)].join(",");

/**
 * The image MIME type to send a timetable image as, or null if it is not one
 * Gemini can read. Falls back to the extension because browsers report HEIC
 * files with an empty type.
 */
export function timetableImageType(file: File) : string
{
    if(file == null)
        return null;

    if(TIMETABLE_IMAGE_TYPES.includes(file.type))
        return file.type;

    const extension = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
    return (file.type == "" || file.type == "application/octet-stream") && extension != null
        ? TIMETABLE_IMAGE_EXTENSIONS[extension] ?? null
        : null;
}

export function formatBytes(bytes: number) : string
{
    if(bytes >= 1024 * 1024)
        return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;

    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

/**
 * Checks a file before it is sent anywhere. Returns a message to show the user,
 * or null when the file is fine — catching this client-side means an oversized
 * file gets an instant, specific explanation instead of a failed round trip.
 */
export function checkUploadSize(file: File) : string
{
    if(file == null)
        return "No file was selected";

    if(file.size == 0)
        return "That file is empty";

    if(file.size > MAX_UPLOAD_BYTES)
        return `That file is ${formatBytes(file.size)} — the limit is ${formatBytes(MAX_UPLOAD_BYTES)}. Please compress it and try again.`;

    return null;
}
