import { after } from "next/server";
import { readText } from "@/lib/body";
import { publishHome } from "@/lib/slack-home";
import { unfurlLinks, type LinkSharedEvent } from "@/lib/slack-links";
import { verifySlackRequest } from "@/lib/slack-verify";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

export async function POST(request: Request) {
  // Read before the signature can be checked, so only so much of it.
  const body = await readText(request, 1024 * 1024);
  if (body === null || !verifySlackRequest(request, body)) {
    return new Response("Unauthorized", { status: 401 });
  }

  let data: {
    type?: string;
    challenge?: unknown;
    event?: { type?: string; user?: unknown; tab?: unknown };
  };
  try {
    data = JSON.parse(body);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  if (data.type === "url_verification" && typeof data.challenge === "string") {
    return new Response(data.challenge, {
      headers: { "Content-Type": "text/plain" },
    });
  }

  // Slack wants a 200 within 3 seconds, so unfurl after responding.
  if (data.type === "event_callback" && data.event?.type === "link_shared") {
    const event = data.event as LinkSharedEvent;
    after(async () => {
      try {
        await unfurlLinks(event);
      } catch (error) {
        console.error("slack unfurl failed:", errorMessage(error));
      }
    });
  }

  // The same event fires for the Messages tab, which has nothing to draw.
  const opened = data.event;
  if (
    data.type === "event_callback" &&
    opened?.type === "app_home_opened" &&
    opened.tab === "home" &&
    typeof opened.user === "string"
  ) {
    const slackUserId = opened.user;
    after(async () => {
      try {
        await publishHome(slackUserId);
      } catch (error) {
        console.error("slack home failed:", errorMessage(error));
      }
    });
  }

  return new Response(null, { status: 200 });
}
