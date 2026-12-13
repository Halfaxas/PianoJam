import { useEffect, useId, useRef, useState } from "react";
import type { SongControl } from "@pianojam/shared";
import { SONG_LIMITS } from "@pianojam/shared";
import { useDisplayStore } from "../../state/displayStore";
import { useIsAdmin } from "../../state/roomStore";
import { useSongStore } from "../../state/songStore";
import { toast } from "../../state/toastStore";
import { getSocket } from "../../lib/socket";
import { BUNDLED_SONGS, parseMidiBuffer } from "../../song/bundled";
import { currentPositionSec, exitWaitMode, startWaitMode } from "../../song/engine";
import { Icon } from "../Icon";

function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Admin: the song picker, kept out of the main panel behind "Change song"
 * so the panel stays uncluttered. The loaded song is highlighted.
 */
function SongPicker({ onClose, showBack }: { onClose: () => void; showBack: boolean }) {
  const song = useSongStore((s) => s.song);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async (buffer: ArrayBuffer, fallbackTitle: string, busyKey: string) => {
    setBusy(busyKey);
    try {
      const parsed = await parseMidiBuffer(buffer, fallbackTitle);
      if (!parsed) {
        toast.error(
          `Couldn't read that as a playable MIDI song (up to ${SONG_LIMITS.maxNotes} notes).`,
        );
        return;
      }
      getSocket().emit("song:load", parsed, (res) => {
        if (!res.ok) toast.error(res.error);
        else onClose();
      });
    } finally {
      setBusy(null);
    }
  };

  const loadBundled = async (id: string) => {
    const bundled = BUNDLED_SONGS.find((s) => s.id === id);
    if (!bundled || busy) return;
    try {
      const res = await fetch(bundled.url);
      if (!res.ok) throw new Error();
      await load(await res.arrayBuffer(), bundled.title, id);
    } catch {
      setBusy(null);
      toast.error("Couldn't fetch that sample song.");
    }
  };

  const loadFile = async (file: File) => {
    if (busy) return;
    const fallback = file.name.replace(/\.(mid|midi)$/i, "");
    await load(await file.arrayBuffer(), fallback, "upload");
  };

  return (
    <div className="song-picker">
      <div className="row-between">
        <span className="mode-picker-label">Pick a song for the room</span>
        {showBack && (
          <button className="btn ghost small" onClick={onClose}>
            Back
          </button>
        )}
      </div>
      {BUNDLED_SONGS.map((s) => {
        const selected = song?.title === s.title;
        return (
          <button
            key={s.id}
            className={`list-item${selected ? " selected" : ""}`}
            aria-pressed={selected}
            disabled={busy !== null}
            onClick={() => void loadBundled(s.id)}
          >
            <Icon name="music" size={14} /> {s.title}
            {busy === s.id ? (
              <span className="spinner list-item-spinner" />
            ) : (
              selected && <span className="song-loaded-badge">Loaded</span>
            )}
          </button>
        );
      })}
      <input
        ref={fileRef}
        type="file"
        accept=".mid,.midi"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void loadFile(file);
        }}
      />
      <button
        className="btn ghost"
        disabled={busy !== null}
        onClick={() => fileRef.current?.click()}
      >
        <Icon name="upload" size={14} /> Upload a .mid file
        {busy === "upload" && <span className="spinner" />}
      </button>
      <div className="hint">Loading a song replaces the current one for everyone.</div>
    </div>
  );
}

const emitControl = (control: SongControl) => getSocket().emit("song:control", control);

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const TEMPO_STEP_PCT = 5;
const MIN_TEMPO_PCT = Math.round(SONG_LIMITS.minRate * 100);
const MAX_TEMPO_PCT = Math.round(SONG_LIMITS.maxRate * 100);

/**
 * A compact "- value +" control. The value itself is a button that resets
 * to the default. Read-only (no buttons) for players who can't change it.
 */
function Stepper({
  label,
  value,
  readOnly,
  canDecrease,
  canIncrease,
  isDefault,
  onDecrease,
  onIncrease,
  onReset,
  decreaseLabel,
  increaseLabel,
  resetLabel,
}: {
  label: string;
  value: string;
  readOnly: boolean;
  canDecrease: boolean;
  canIncrease: boolean;
  isDefault: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
  onReset: () => void;
  decreaseLabel: string;
  increaseLabel: string;
  resetLabel: string;
}) {
  const labelId = useId();
  return (
    <div className="stepper-field">
      <span className="stepper-label" id={labelId}>
        {label}
      </span>
      <div
        className={`stepper${readOnly ? " read-only" : ""}`}
        role="group"
        aria-labelledby={labelId}
      >
        {!readOnly && (
          <button
            type="button"
            className="stepper-btn"
            aria-label={decreaseLabel}
            disabled={!canDecrease}
            onClick={onDecrease}
          >
            −
          </button>
        )}
        {readOnly ? (
          <span className="stepper-value">{value}</span>
        ) : (
          <button
            type="button"
            className="stepper-value"
            title={isDefault ? undefined : resetLabel}
            aria-label={`${label} ${value}${isDefault ? "" : `. ${resetLabel}`}`}
            disabled={isDefault}
            onClick={onReset}
          >
            {value}
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            className="stepper-btn"
            aria-label={increaseLabel}
            disabled={!canIncrease}
            onClick={onIncrease}
          >
            +
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The room player: plays the song for everyone. Transport (play/pause,
 * stop), a seek bar with elapsed and total time, then tempo and transpose.
 * Only the admin can operate it; everyone else sees its state.
 */
function PlayerSection() {
  const isAdmin = useIsAdmin();
  const song = useSongStore((s) => s.song);
  const playback = useSongStore((s) => s.playback);
  const state = playback?.state ?? "stopped";
  const rate = playback?.rate ?? 1;
  const transposeNow = playback?.transpose ?? 0;

  // Live position for the UI only; the engine owns the clock.
  const [pos, setPos] = useState(0);
  const dragging = useRef(false);
  useEffect(() => {
    const t = setInterval(() => {
      if (dragging.current) return;
      const shared = useSongStore.getState().playback;
      setPos(shared && shared.state !== "stopped" ? currentPositionSec() : 0);
    }, 200);
    return () => clearInterval(t);
  }, []);

  // Local copies so quick repeated clicks step from the latest value
  // instead of the last server echo.
  const [tempoPct, setTempoPct] = useState(Math.round(rate * 100));
  const [transpose, setTranspose] = useState(transposeNow);
  useEffect(() => setTempoPct(Math.round(rate * 100)), [rate]);
  useEffect(() => setTranspose(transposeNow), [transposeNow]);

  if (!song) return null;
  const duration = song.durationSec;
  const shownPos = clamp(pos, 0, duration);
  const fillPct = duration > 0 ? (shownPos / duration) * 100 : 0;

  const setTempo = (pct: number) => {
    const next = clamp(pct, MIN_TEMPO_PCT, MAX_TEMPO_PCT);
    setTempoPct(next);
    emitControl({ type: "rate", rate: next / 100 });
  };
  const setSemitones = (st: number) => {
    const next = clamp(st, -SONG_LIMITS.maxTranspose, SONG_LIMITS.maxTranspose);
    setTranspose(next);
    emitControl({ type: "transpose", semitones: next });
  };
  const commitSeek = (value: number) => {
    dragging.current = false;
    emitControl({ type: "seek", positionSec: value });
  };

  const status =
    state === "stopped"
      ? null
      : state === "paused"
        ? "Paused"
        : playback?.mode === "keepup"
          ? "Room challenge"
          : "Playing";

  return (
    <section className="song-section" aria-labelledby="song-player-title">
      <div className="song-section-head">
        <h3 className="song-section-title" id="song-player-title">
          Player
        </h3>
        {status && (
          <span className={`song-status${state === "playing" ? " live" : ""}`}>{status}</span>
        )}
      </div>

      <div className="player-transport">
        {isAdmin && (
          <>
            <button
              className="btn primary player-btn"
              aria-label={
                state === "playing" ? "Pause" : state === "paused" ? "Resume" : "Play for the room"
              }
              title={state === "playing" ? "Pause" : state === "paused" ? "Resume" : "Play for the room"}
              onClick={() =>
                emitControl(state === "playing" ? { type: "pause" } : { type: "play", mode: "play" })
              }
            >
              <Icon name={state === "playing" ? "pause" : "play"} size={16} />
            </button>
            <button
              className="btn ghost player-btn"
              aria-label="Stop"
              title="Stop"
              disabled={state === "stopped"}
              onClick={() => emitControl({ type: "stop" })}
            >
              <Icon name="stop" size={16} />
            </button>
          </>
        )}
        <span className="player-time" aria-hidden="true">
          {formatTime(shownPos)}
        </span>
        {isAdmin ? (
          <input
            type="range"
            className="scrubber"
            style={{ "--fill": `${fillPct}%` } as React.CSSProperties}
            min={0}
            max={Math.ceil(duration)}
            step={0.1}
            value={shownPos}
            disabled={state === "stopped"}
            aria-label="Position"
            aria-valuetext={`${formatTime(shownPos)} of ${formatTime(duration)}`}
            title={state === "stopped" ? "Press play to seek" : "Position"}
            onChange={(e) => {
              dragging.current = true;
              setPos(Number(e.target.value));
            }}
            onPointerUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
            // Keyboard seeking commits too; pointerup never fires for it.
            onKeyUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
            onBlur={() => {
              dragging.current = false;
            }}
          />
        ) : (
          <div
            className="progress"
            role="progressbar"
            aria-label="Position"
            aria-valuemin={0}
            aria-valuemax={Math.ceil(duration)}
            aria-valuenow={Math.round(shownPos)}
            aria-valuetext={`${formatTime(shownPos)} of ${formatTime(duration)}`}
          >
            <i style={{ width: `${fillPct}%` }} />
          </div>
        )}
        <span className="player-time" aria-hidden="true">
          {formatTime(duration)}
        </span>
      </div>

      <div className="player-settings">
        <Stepper
          label="Tempo"
          value={`${tempoPct}%`}
          readOnly={!isAdmin}
          canDecrease={tempoPct > MIN_TEMPO_PCT}
          canIncrease={tempoPct < MAX_TEMPO_PCT}
          isDefault={tempoPct === 100}
          onDecrease={() => setTempo(tempoPct - TEMPO_STEP_PCT)}
          onIncrease={() => setTempo(tempoPct + TEMPO_STEP_PCT)}
          onReset={() => setTempo(100)}
          decreaseLabel="Slower"
          increaseLabel="Faster"
          resetLabel="Reset to 100%"
        />
        <Stepper
          label="Transpose"
          value={`${transpose > 0 ? "+" : ""}${transpose} st`}
          readOnly={!isAdmin}
          canDecrease={transpose > -SONG_LIMITS.maxTranspose}
          canIncrease={transpose < SONG_LIMITS.maxTranspose}
          isDefault={transpose === 0}
          onDecrease={() => setSemitones(transpose - 1)}
          onIncrease={() => setSemitones(transpose + 1)}
          onReset={() => setSemitones(0)}
          decreaseLabel="Down one semitone"
          increaseLabel="Up one semitone"
          resetLabel="Reset to 0"
        />
      </div>
      {!isAdmin && <p className="song-note">Only the room admin controls the player.</p>}
    </section>
  );
}

/** Room challenge: the existing Keep Up mode (room-wide, graded). */
function RoomChallengeCard() {
  const isAdmin = useIsAdmin();
  const playback = useSongStore((s) => s.playback);
  const running = playback !== null && playback.state !== "stopped" && playback.mode === "keepup";

  if (running) {
    return (
      <div className="practice-card live">
        <span className="practice-card-title">
          <Icon name="flag" size={14} /> Room challenge
        </span>
        <span className="practice-card-desc">
          {playback.state === "paused" ? "Paused" : "In progress. Everyone is scored."}
        </span>
        {isAdmin && (
          <button className="btn ghost small" onClick={() => emitControl({ type: "stop" })}>
            End challenge
          </button>
        )}
      </div>
    );
  }

  const start = () => {
    // A Room challenge is a fresh Keep Up session: end whatever the player
    // is doing first (the server only adopts a new mode from "stopped").
    exitWaitMode();
    if (playback && playback.state !== "stopped") emitControl({ type: "stop" });
    emitControl({ type: "play", mode: "keepup" });
  };

  return (
    <span
      className="tooltip-wrap block"
      data-tip={isAdmin ? undefined : "Only the room admin can start it"}
    >
      <button className="practice-card" disabled={!isAdmin} onClick={start}>
        <span className="practice-card-title">
          <Icon name="flag" size={14} /> Room challenge
        </span>
        <span className="practice-card-desc">The whole room, scored.</span>
      </button>
    </span>
  );
}

/** On my own: solo Wait mode, local only. */
function SoloCard() {
  const playback = useSongStore((s) => s.playback);
  const solo = useSongStore((s) => s.solo);
  const sharedActive = playback !== null && playback.state !== "stopped";

  if (solo.active) {
    return (
      <div className="practice-card live">
        <span className="practice-card-title">
          <Icon name="target" size={14} /> On my own
        </span>
        <span className="practice-card-stats">
          <span className="song-hud-good">{solo.correct} hit</span>
          <span className="song-hud-bad">{solo.wrong} wrong</span>
          <b>{solo.accuracy}%</b>
        </span>
        <button className="btn ghost small" onClick={() => exitWaitMode()}>
          Stop practicing
        </button>
      </div>
    );
  }

  return (
    <span
      className="tooltip-wrap block"
      data-tip={sharedActive ? "Available once the room player stops" : undefined}
    >
      <button
        className="practice-card"
        disabled={sharedActive}
        onClick={() => {
          if (!startWaitMode()) toast.error("Solo practice isn't available right now.");
        }}
      >
        <span className="practice-card-title">
          <Icon name="target" size={14} /> On my own
        </span>
        <span className="practice-card-desc">Song waits for the right notes.</span>
        {solo.lastAccuracy !== null && (
          <span className="practice-card-last">Last run {solo.lastAccuracy}%</span>
        )}
      </button>
    </span>
  );
}

function PracticeSection() {
  return (
    <section className="song-section" aria-labelledby="song-practice-title">
      <div className="song-section-head">
        <h3 className="song-section-title" id="song-practice-title">
          Practice
        </h3>
      </div>
      <div className="practice-choices">
        <RoomChallengeCard />
        <SoloCard />
      </div>
    </section>
  );
}

/** Per-client display toggle; nothing here affects other players. */
function DisplayToggle() {
  const noteLabels = useDisplayStore((s) => s.noteLabels);
  const setNoteLabels = useDisplayStore((s) => s.setNoteLabels);
  return (
    <label className="checkbox song-display">
      <input
        type="checkbox"
        checked={noteLabels}
        onChange={(e) => setNoteLabels(e.target.checked)}
      />
      Show note names on falling notes
    </label>
  );
}

/*
 * Song panel structure:
 *   header   song title + meta, "Change song" (admin)
 *   Player   transport + position, tempo and transpose steppers
 *   Practice Room challenge (Keep Up) | On my own (Wait mode)
 *   display  note-name labels (local)
 */
export function SongPanel() {
  const isAdmin = useIsAdmin();
  const song = useSongStore((s) => s.song);
  const loadedBy = useSongStore((s) => s.loadedBy);
  const [pickerOpen, setPickerOpen] = useState(false);

  // The picker takes over the panel; with no song yet it is the only view
  // that makes sense for the admin.
  if (isAdmin && (pickerOpen || !song)) {
    return (
      <div className="song-panel">
        <SongPicker onClose={() => setPickerOpen(false)} showBack={song !== null} />
      </div>
    );
  }

  return (
    <div className="song-panel">
      {song ? (
        <div className="song-current">
          <div className="song-current-info">
            <span className="song-title">
              <Icon name="music" size={14} /> {song.title}
            </span>
            <span className="song-meta">
              {formatTime(song.durationSec)} · {song.notes.length} notes
              {loadedBy ? ` · loaded by ${loadedBy}` : ""}
            </span>
          </div>
          {isAdmin && (
            <button className="btn ghost small" onClick={() => setPickerOpen(true)}>
              Change song
            </button>
          )}
        </div>
      ) : (
        <div className="hint">No song loaded yet. The room admin can load one.</div>
      )}

      {song && <PlayerSection />}
      {song && <PracticeSection />}
      <DisplayToggle />
    </div>
  );
}
