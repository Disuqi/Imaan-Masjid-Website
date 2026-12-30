"use client"
import Link from "next/link";
import {Button} from "@mui/joy";
import {MouseEvent, ReactNode} from "react";
import {scrollToHashTarget} from "@/lib/utils/scroll";

export default function LinkButton(props: {href : string, className?: string, size?: "md" | "sm" | "lg", variant?: "solid" | "soft" | "outlined" | "plain", endDecorator?: ReactNode, onClick?: (e: MouseEvent<HTMLAnchorElement>) => void, children : ReactNode})
{
    let className = props.className;
    if (className == null)
    {
        className = "bg-primary-100 text-text-100 hover:bg-primary-200 hover:text-text-200 transition duration-150 ease-in-out font-default";
    }else
    {
        const result = className.match("font");
        if (result == null || result.length == 0)
        {
            className += " font-default";
        }
    }

    const handleClick = (e: MouseEvent<HTMLAnchorElement>) =>
    {
        scrollToHashTarget(e, props.href);
        props.onClick?.(e);
    };

    // The Button itself is the link. It used to be a div with the Link nested
    // inside, so only the label was clickable: a click on the padding or the
    // arrow did nothing, and visitors had to click a second time.
    return <Button component={Link} href={props.href} onClick={handleClick} variant={props.variant} size={props.size}
                   endDecorator={props.endDecorator} className={className}>
        {props.children}
    </Button>
}
