import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { RoomSummary, RoomVisibility, SoundMode } from "@pianojam/shared";
import { ROOM_LIMITS } from "@pianojam/shared";
import { getSocket } from "../lib/socket";
import { parseRoomInput } from "../lib/share";
import { saveAdminToken } from "../state/profileStore";
import { toast } from "../state/toastStore";
import { getInstrument } from "../audio/instruments";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";

/*
 * Home page structure, one column:
 *   navbar (logo + live-room count)
 *   StartPanel: "Start jamming" (defaults) and "Room options" (a modal with
 *               every creation option and its own "Start jamming")
 *   LobbyPanel: live room browser, empty state, join by pasted link or ID
 *   footer
 */

function Logo() {
  return (
    <div className="logo">
      <span className="logo-keys" aria-hidden="true">
        <i /><i /><i /><i />
      </span>
      <span className="logo-word">
        Piano<b>Jam</b>
      </span>
    </div>
  );
}

const VISIBILITY_OPTIONS: { id: RoomVisibility; label: string; hint: string }[] = [
  { id: "public", label: "Public", hint: "Listed in Live rooms, anyone can join." },
  { id: "private", label: "Private", hint: "Listed, but joining needs your invite link." },
  { id: "hidden", label: "Hidden", hint: "Not listed anywhere; invite link only." },
];

interface RoomOptions {
  name: string;
  maxPlayers: number;
  chatEnabled: boolean;
  soundMode: SoundMode;
  visibility: RoomVisibility;
}

/** "Start jamming" defaults: a public solo-instrument room for 4, chat on. */
const DEFAULT_OPTIONS: RoomOptions = {
  name: "",
  maxPlayers: 4,
  chatEnabled: true,
  soundMode: "admin",
  visibility: "public",
};

function describeOptions(o: RoomOptions): string {
  const visibility = VISIBILITY_OPTIONS.find((v) => v.id === o.visibility)!.label;
  return [
    `${visibility} room`,
    o.soundMode === "orchestra" ? "Orchestra" : "Solo instrument",
    `${o.maxPlayers} ${o.maxPlayers === 1 ? "player" : "players"}`,
    o.chatEnabled ? "Chat on" : "Chat off",
  ].join(" · ");
}

/** Creates a room and navigates into it. Shared by the start panel, the options modal and the lobby's empty state. */
function useCreateRoom() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const create = useCallback(
    (options: RoomOptions) => {
      setBusy(true);
      getSocket().emit("room:create", { ...options, name: options.name.trim() }, (res) => {
        setBusy(false);
        if (res.ok) {
          saveAdminToken(res.data.room.id, res.data.adminToken);
          // Carry the invite in the URL so joining and sharing work
          // right away for non-public rooms.
          navigate(
            res.data.room.visibility === "public"
              ? `/room/${res.data.room.id}`
              : `/room/${res.data.room.id}?invite=${res.data.inviteToken}`,
          );
        } else {
          toast.error(res.error);
        }
      });
    },
    [navigate],
  );

  return { create, busy };
}

/** Polls the public room list. `null` while the first answer is pending. */
function useRoomList() {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);

  const refresh = useCallback(() => {
    getSocket().emit("room:list", (list) => setRooms(list));
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  return { rooms, refresh };
}

function RoomOptionsFields({
  options,
  onChange,
}: {
  options: RoomOptions;
  onChange: (patch: Partial<RoomOptions>) => void;
}) {
  return (
    <div className="form room-options-fields">
      <label>
        <span>
          Room name <span className="hint-inline">(optional)</span>
        </span>
        <input
          value={options.name}
          maxLength={ROOM_LIMITS.nameMax}
          placeholder="e.g. Late night jam"
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </label>

      <div className="mode-picker">
        <span className="mode-picker-label">Sound</span>
        <label className={`mode-option${options.soundMode === "admin" ? " selected" : ""}`}>
          <input
            type="radio"
            name="soundMode"
            checked={options.soundMode === "admin"}
            onChange={() => onChange({ soundMode: "admin" })}
          />
          <span>
            <b>Solo instrument</b>
            <small>You pick one sound pack and everyone plays with it.</small>
          </span>
        </label>
        <label className={`mode-option${options.soundMode === "orchestra" ? " selected" : ""}`}>
          <input
            type="radio"
            name="soundMode"
            checked={options.soundMode === "orchestra"}
            onChange={() => onChange({ soundMode: "orchestra" })}
          />
          <span>
            <b>Orchestra</b>
            <small>Everyone picks their own instrument and plays it together.</small>
          </span>
        </label>
      </div>

      <div className="mode-picker">
        <span className="mode-picker-label">Visibility</span>
        <div className="segmented">
          {VISIBILITY_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.id}
              className={`segment${options.visibility === option.id ? " selected" : ""}`}
              aria-pressed={options.visibility === option.id}
              onClick={() => onChange({ visibility: option.id })}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="hint">
          {VISIBILITY_OPTIONS.find((option) => option.id === options.visibility)!.hint}
        </div>
      </div>

      <label>
        Max players: {options.maxPlayers}
        <input
          type="range"
          min={ROOM_LIMITS.minPlayers}
          max={ROOM_LIMITS.maxPlayers}
          value={options.maxPlayers}
          onChange={(e) => onChange({ maxPlayers: Number(e.target.value) })}
        />
      </label>

      <label className="checkbox">
        <input
          type="checkbox"
          checked={options.chatEnabled}
          onChange={(e) => onChange({ chatEnabled: e.target.checked })}
        />
        Enable chat
      </label>
    </div>
  );
}

/**
 * Room options chosen in the modal. Kept at module level so closing and
 * reopening the modal (or leaving the home page and coming back) within
 * this tab keeps what the player picked.
 */
let savedOptions: RoomOptions = DEFAULT_OPTIONS;

function RoomOptionsModal({
  onClose,
  create,
  busy,
}: {
  onClose: () => void;
  create: (options: RoomOptions) => void;
  busy: boolean;
}) {
  const [options, setOptions] = useState<RoomOptions>(savedOptions);
  const update = (patch: Partial<RoomOptions>) => {
    const next = { ...options, ...patch };
    savedOptions = next;
    setOptions(next);
  };

  return (
    <Modal title="Room options" onClose={onClose} width={460}>
      <form
        className="room-options-form"
        onSubmit={(e) => {
          e.preventDefault();
          create(options);
        }}
      >
        <RoomOptionsFields options={options} onChange={update} />
        <button type="submit" className="btn primary full start-btn" disabled={busy}>
          {busy ? "Starting…" : "Start jamming"}
          {busy && <span className="spinner" />}
        </button>
      </form>
    </Modal>
  );
}

function StartPanel({
  create,
  busy,
}: {
  create: (options: RoomOptions) => void;
  busy: boolean;
}) {
  const [optionsOpen, setOptionsOpen] = useState(false);

  return (
    <section className="home-start" aria-label="Start a room">
      <div className="start-actions">
        <button
          className="btn primary start-btn"
          onClick={() => create(DEFAULT_OPTIONS)}
          disabled={busy}
        >
          {busy ? "Starting…" : "Start jamming"}
          {busy && <span className="spinner" />}
        </button>
        <button
          type="button"
          className="btn ghost start-btn"
          aria-haspopup="dialog"
          onClick={() => setOptionsOpen(true)}
        >
          <Icon name="sliders" /> Room options
        </button>
      </div>
      <p className="start-summary">{describeOptions(DEFAULT_OPTIONS)}</p>

      {optionsOpen && (
        <RoomOptionsModal onClose={() => setOptionsOpen(false)} create={create} busy={busy} />
      )}
    </section>
  );
}

function OccupancyMeter({ count, max }: { count: number; max: number }) {
  return (
    <span className="occupancy" aria-label={`${count} of ${max} players`}>
      <span className="occupancy-pips" aria-hidden="true">
        {Array.from({ length: max }, (_, i) => (
          <i key={i} className={i < count ? "on" : undefined} />
        ))}
      </span>
      <span className="occupancy-count" aria-hidden="true">
        {count}/{max}
      </span>
    </span>
  );
}

function LobbyPanel({
  rooms,
  refresh,
  onStartPublic,
  busy,
}: {
  rooms: RoomSummary[] | null;
  refresh: () => void;
  onStartPublic: () => void;
  busy: boolean;
}) {
  const navigate = useNavigate();
  const [joinInput, setJoinInput] = useState("");
  const joinPath = parseRoomInput(joinInput);

  // Rooms you can walk into first, busiest first; invite-only and full last.
  const sorted = rooms
    ? [...rooms].sort((a, b) => {
        const openA = a.visibility === "public" && a.playerCount < a.maxPlayers ? 0 : 1;
        const openB = b.visibility === "public" && b.playerCount < b.maxPlayers ? 0 : 1;
        return openA - openB || b.playerCount - a.playerCount;
      })
    : null;

  return (
    <section className="home-lobby" aria-labelledby="lobby-title">
      <div className="lobby-header">
        <h2 id="lobby-title">Live rooms</h2>
        {rooms && rooms.length > 0 && <span className="lobby-count">{rooms.length}</span>}
        <button className="icon-btn" onClick={refresh} title="Refresh list" aria-label="Refresh list">
          <Icon name="refresh" size={14} />
        </button>
      </div>

      <div className="room-list" aria-live="polite">
        {sorted === null && <div className="hint">Looking for rooms…</div>}
        {sorted?.length === 0 && (
          <div className="lobby-empty">
            <p className="lobby-empty-title">No open rooms right now</p>
            <p className="hint">
              Start one and it shows up here for anyone to drop in. Rooms close a minute after
              the last player leaves.
            </p>
            <button className="btn ghost" onClick={onStartPublic} disabled={busy}>
              Start a public room
            </button>
          </div>
        )}
        {sorted?.map((room) => {
          const full = room.playerCount >= room.maxPlayers;
          const inviteOnly = room.visibility !== "public";
          return (
            <div key={room.id} className={`room-row${full || inviteOnly ? " closed" : ""}`}>
              <div className="room-row-info">
                <span className="room-name">
                  {inviteOnly && (
                    <span className="lock" title="Joining needs an invite link">
                      <Icon name="lock" size={12} />
                    </span>
                  )}
                  {room.name}
                </span>
                <span className="room-meta">
                  {room.soundMode === "orchestra"
                    ? "Orchestra"
                    : getInstrument(room.instrumentId).label}
                  {room.chatEnabled ? " · chat" : ""}
                  {inviteOnly ? " · invite only" : ""}
                </span>
              </div>
              <OccupancyMeter count={room.playerCount} max={room.maxPlayers} />
              <button
                className="btn ghost room-join"
                disabled={full || inviteOnly}
                title={inviteOnly ? "Ask someone in the room for an invite link" : undefined}
                aria-label={full || inviteOnly ? undefined : `Join ${room.name}`}
                onClick={() => navigate(`/room/${room.id}`)}
              >
                {full ? "Full" : inviteOnly ? "Invite only" : "Join"}
              </button>
            </div>
          );
        })}
      </div>

      <form
        className="join-by-id"
        onSubmit={(e) => {
          e.preventDefault();
          if (joinPath) navigate(joinPath);
        }}
      >
        <input
          value={joinInput}
          placeholder="Paste a room link or ID"
          aria-label="Room link or ID"
          onChange={(e) => setJoinInput(e.target.value)}
        />
        <button type="submit" className="btn ghost" disabled={!joinPath}>
          Join
        </button>
      </form>
    </section>
  );
}

export function HomePage() {
  const { create, busy } = useCreateRoom();
  const { rooms, refresh } = useRoomList();
  const live = rooms?.reduce((n, r) => n + r.playerCount, 0) ?? 0;

  return (
    <div className="home-page">
      <nav className="navbar">
        <Logo />
        {rooms && rooms.length > 0 && (
          <span className="live-indicator">
            <span className="live-dot" aria-hidden="true" />
            {live} playing in {rooms.length} {rooms.length === 1 ? "room" : "rooms"}
          </span>
        )}
      </nav>

      <main className="home-main">
        <StartPanel create={create} busy={busy} />
        <LobbyPanel
          rooms={rooms}
          refresh={refresh}
          busy={busy}
          onStartPublic={() => create(DEFAULT_OPTIONS)}
        />
      </main>

      <footer className="home-footer">
        <p>MIDI keyboards work in Chrome, Edge, Opera and Safari.</p>
      </footer>
    </div>
  );
}
