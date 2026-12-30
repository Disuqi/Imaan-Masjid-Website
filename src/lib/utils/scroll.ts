"use client"
import {MouseEvent} from "react";

/**
 * Smooth-scrolls to a hash link's target when it is on the current page, and
 * reports whether it did.
 *
 * Next's Link treats a link to the hash already in the URL as a no-op, so a
 * second click on "About" would otherwise do nothing. When the target is not on
 * this page (e.g. "/#about" from /events), the click is left alone and Next
 * navigates normally.
 *
 * Pass block "nearest" to scroll only as far as needed to bring the target into
 * view, and not at all when it is already visible.
 */
export function scrollToHashTarget(e: MouseEvent<HTMLAnchorElement>, href: string,
                                   block: ScrollLogicalPosition = "start") : boolean
{
    const hashIndex = href.indexOf("#");
    if(hashIndex == -1)
        return false;

    const target = document.getElementById(href.slice(hashIndex + 1));
    if(target == null)
        return false;

    e.preventDefault();
    target.scrollIntoView({ behavior: "smooth", block });
    return true;
}
