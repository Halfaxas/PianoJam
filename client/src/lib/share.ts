import { useRoomStore } from "../state/roomStore";
import { toast } from "../state/toastStore";

/** The link that lets someone else join the current room. Non-public rooms
 *  are invite-link-only, so the link must carry the invite token. */
export function roomLink(): string | null {
  const { room, inviteToken } = useRoomStore.getState();
  if (!room) return null;
  const invite = room.visibility !== "public" && inviteToken ? `?invite=${inviteToken}` : "";
  return `${window.location.origin}/room/${room.id}${invite}`;
}

/** Copies the room link and reports the result with a toast. */
export async function copyRoomLink(): Promise<void> {
  const url = roomLink();
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    toast.success("Room link copied. Send it to a friend.");
  } catch {
    toast.error(`Couldn't copy automatically. The link is: ${url}`);
  }
}

/**
 * Accepts what people actually paste into "join by ID": a bare room ID, or a
 * full room link (optionally with ?invite=...). Returns the in-app path to
 * navigate to, or null if nothing usable was entered.
 */
export function parseRoomInput(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const match = text.match(/\/room\/([A-Za-z0-9_-]+)(\?[^#\s]*)?/);
  if (match) {
    const invite = new URLSearchParams(match[2] ?? "").get("invite");
    return `/room/${match[1]}${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`;
  }
  const id = text.replace(/^#/, "");
  return /^[A-Za-z0-9_-]+$/.test(id) ? `/room/${id}` : null;
}
