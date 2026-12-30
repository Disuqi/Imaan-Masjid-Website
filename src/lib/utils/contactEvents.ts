/**
 * Fired on window when a visitor clicks a link that has no page of its own and
 * leads to the contact details instead (Quran Classes, Volunteer, ...). The
 * contact details listen for it and say what the visitor came to ask about.
 */
export const CONTACT_REQUESTED = "contact-requested";

/** What the visitor wants to get in touch about. */
export type ContactTopic = "contact" | "counselling" | "quran" | "volunteer";

export function requestContact(topic: ContactTopic) : void
{
    window.dispatchEvent(new CustomEvent<ContactTopic>(CONTACT_REQUESTED, { detail: topic }));
}
