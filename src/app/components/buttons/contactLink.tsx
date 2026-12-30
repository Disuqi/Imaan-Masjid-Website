"use client"
import Link from "next/link";
import {MouseEvent, ReactNode} from "react";
import {IoChatbubbleEllipsesOutline} from "react-icons/io5";
import {scrollToHashTarget} from "@/lib/utils/scroll";
import {ContactTopic, requestContact} from "@/lib/utils/contactEvents";

/**
 * A footer link for something with no page of its own. Instead of a dead
 * "#footer" jump, it brings the contact details into view and tells them what
 * the visitor wants to ask about. The chat icon marks it as "ask us" rather
 * than a page.
 */
export default function ContactLink(props: {topic: ContactTopic, title: string, className?: string, children: ReactNode})
{
    const onClick = (e: MouseEvent<HTMLAnchorElement>) =>
    {
        // "nearest": the footer is usually already on screen, and scrolling it
        // anyway made the page jump.
        scrollToHashTarget(e, "#contact", "nearest");
        requestContact(props.topic);
    };

    return <Link href="#contact" onClick={onClick} title={props.title}
                 className={`group inline-flex flex-row items-center gap-1.5 ${props.className ?? ""}`}>
        {props.children}
        <IoChatbubbleEllipsesOutline aria-hidden className="w-4 h-4 opacity-50 group-hover:opacity-100 transition duration-100 ease-out"/>
    </Link>
}
