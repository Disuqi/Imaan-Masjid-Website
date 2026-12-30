"use client"
import {useEffect, useRef, useState} from "react";
import toast from "react-hot-toast";
import {IoChatbubbleEllipsesOutline} from "react-icons/io5";
import {CONTACT_REQUESTED, ContactTopic} from "@/lib/utils/contactEvents";

/**
 * What to say when a visitor arrives from a link with no page of its own, so
 * it is clear why they landed on the contact details rather than a page.
 */
const PROMPTS: Record<ContactTopic, {title: string, text: string}> = {
    contact: { title: "Get in touch", text: "Call, email or visit us. We're happy to help." },
    counselling: { title: "Counselling services", text: "Call or email us to ask about counselling, and we'll get back to you." },
    quran: { title: "Quran classes", text: "Call or email us to ask about Quran classes and when they run." },
    volunteer: { title: "Volunteering", text: "We'd love your help. Call or email us to find out how to get involved." }
};

/** How long the box stays highlighted, matching the toast so both go together. */
const HIGHLIGHT_MS = 5000;

/** One id for every prompt, so a second click replaces the toast instead of stacking. */
const TOAST_ID = "contact-prompt";

export default function ContactInfo()
{
    // Counts requests: 0 is "not highlighted", and a new number replays the glow.
    const [highlight, setHighlight] = useState(0);
    const timer = useRef<ReturnType<typeof setTimeout>>(null);

    useEffect(() =>
    {
        const onRequest = (e: Event) =>
        {
            const prompt = PROMPTS[(e as CustomEvent<ContactTopic>).detail];

            // A floating toast rather than text inside the box: adding a line to
            // the footer pushed everything below it down.
            toast(<span><span className="font-semibold">{prompt.title}.</span> {prompt.text}</span>, {
                id: TOAST_ID,
                position: "bottom-center",
                duration: HIGHLIGHT_MS,
                icon: <IoChatbubbleEllipsesOutline className="w-5 h-5 shrink-0 text-accent-200"/>
            });

            setHighlight((count) => count + 1);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setHighlight(0), HIGHLIGHT_MS);
        };
        window.addEventListener(CONTACT_REQUESTED, onRequest);
        return () =>
        {
            window.removeEventListener(CONTACT_REQUESTED, onRequest);
            clearTimeout(timer.current);
        };
    }, []);

    // The highlight only changes colours and a shadow, never size or spacing:
    // the padding and border are always there, just transparent until needed.
    return <div
        id="contact"
        className={`relative scroll-mt-[12vh] flex flex-col gap-2 max-w-xs -m-4 p-4 rounded-xl border transition-colors duration-700
            ${highlight > 0 ? "bg-primary-100/60 border-accent-100" : "bg-transparent border-transparent"}`}>
        {highlight > 0 &&
            // Keyed so a second click restarts the glow. Absolutely positioned,
            // so it is drawn over the box without taking up any room.
            <span key={highlight} aria-hidden className="absolute inset-0 rounded-xl pointer-events-none animate-contact-glow"/>}
        <h1 className="font-bold text-xl lg:text-2xl text-text-100">
            Contact Info
        </h1>

        <div className="text-md lg:text-lg flex flex-col gap-2">
            <div className="flex flex-row justify-start gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.5"
                     stroke="currentColor" className="w-5 h-5 shrink-0 mt-1">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z"/>
                    <path strokeLinecap="round" strokeLinejoin="round"
                          d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z"/>
                </svg>
                <p>
                    270 Bridgeman Street
                    <br/>
                    Bolton
                    <br/>
                    BL3 6SA
                </p>
            </div>
            <a href="tel:+447581358270"
               className="flex flex-row items-center justify-start gap-2 hover:text-primary-100 transition duration-100 ease-out">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.5"
                     stroke="currentColor" className="w-5 h-5 shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round"
                          d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z"/>
                </svg>
                <span>+44 7581 358270</span>
            </a>
            <a href="mailto:Rizgarib@gmail.com"
               className="flex flex-row items-center justify-start gap-2 hover:text-primary-100 transition duration-100 ease-out">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.5"
                     stroke="currentColor" className="w-5 h-5 shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round"
                          d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"/>
                </svg>
                <span>Rizgarib@gmail.com</span>
            </a>
            <div className="flex flex-row items-center justify-start gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.5"
                     stroke="currentColor" className="w-5 h-5 shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z"/>
                </svg>
                <p>Dhuhur - Isha</p>
            </div>
        </div>
    </div>
}
