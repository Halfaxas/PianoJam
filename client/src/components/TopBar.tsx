import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAudioStore } from "../state/audioStore";
import { useIsAdmin, useRoomStore } from "../state/roomStore";
import { useUiStore, type PanelId } from "../state/uiStore";
import { startRecording, stopRecording } from "../audio/recorder";
import { getInstrument } from "../audio/instruments";
import { toast } from "../state/toastStore";
import { copyRoomLink } from "../lib/share";
import { Icon } from "./Icon";

interface Props {
  chatVisible: boolean;
  toggleChat: () => void;
  onRecordingReady: (blob: Blob) => void;
}

function RecordingClock({ startedAt }: { startedAt: number }) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.floor((Date.now() - startedAt) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  return (
    <span className="rec-clock">
      {mm}:{ss}
    </span>
  );
}

/*
 * Top bar layout:
 *   left   Leave, room title + meta
 *   center tool groups: [instrument, metronome, song] [record] [colors, settings]
 *   right  input readouts (OCT, MIDI, PED; not buttons), Share, Chat
 */
export function TopBar({ chatVisible, toggleChat, onRecordingReady }: Props) {
  const navigate = useNavigate();
  const room = useRoomStore((s) => s.room);
  const playerCount = useRoomStore((s) => s.players.length);
  const unread = useRoomStore((s) => s.unread);
  const isAdmin = useIsAdmin();
  const openPanel = useUiStore((s) => s.openPanel);
  const setOpenPanel = useUiStore((s) => s.setOpenPanel);
  const instrumentId = useAudioStore((s) => s.instrumentId);
  const instrumentLoading = useAudioStore((s) => s.instrumentLoading);
  const midiDevices = useAudioStore((s) => s.midiDevices);
  const qwertyOctave = useAudioStore((s) => s.qwertyOctave);
  const pedalDown = useAudioStore((s) => s.pedalDown);
  const recording = useAudioStore((s) => s.recording);
  const recordingStartedAt = useAudioStore((s) => s.recordingStartedAt);

  const roomFull = room !== null && playerCount >= room.maxPlayers;

  const toggle = (panel: Exclude<PanelId, null>) =>
    setOpenPanel(openPanel === panel ? null : panel);

  const onRecordClick = async () => {
    try {
      if (!recording) {
        await startRecording();
        toast.info("Recording started.");
      } else {
        onRecordingReady(await stopRecording());
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Recording failed.");
    }
  };

  // Every top-bar control is a .tip: below 1100px the labels collapse to
  // icons and the styled tooltip (see styles.css "tooltip") names them.
  const toolButton = (panel: Exclude<PanelId, null>) =>
    `btn tool tip${openPanel === panel ? " selected" : ""}`;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="btn ghost icon-only tip"
          onClick={() => navigate("/")}
          data-tip="Leave room"
          data-tip-align="start"
        >
          <Icon name="arrow-left" /> <span className="btn-label">Leave</span>
        </button>
        <div className="room-title">
          <span className="room-name">{room?.name ?? "…"}</span>
          {room && (
            <span className="room-id">
              #{room.id} · {room.soundMode === "orchestra" ? "orchestra" : "solo instrument"} ·{" "}
              {playerCount}/{room.maxPlayers}
            </span>
          )}
        </div>
      </div>

      <div className="topbar-center">
        <div className="tool-group" role="group" aria-label="Instrument and practice">
          <button
            className={toolButton("sound")}
            aria-expanded={openPanel === "sound"}
            onClick={() => toggle("sound")}
            aria-label={`Sound pack: ${getInstrument(instrumentId).label}`}
            data-tip={`Sound pack: ${getInstrument(instrumentId).label}`}
            data-tip-always
          >
            <Icon name="piano" />{" "}
            <span className="btn-label">{getInstrument(instrumentId).label}</span>
            {instrumentLoading && <span className="spinner" />}
          </button>
          <button
            className={toolButton("metronome")}
            aria-expanded={openPanel === "metronome"}
            onClick={() => toggle("metronome")}
            data-tip="Metronome"
          >
            <Icon name="metronome" /> <span className="btn-label">Metronome</span>
          </button>
          <button
            className={toolButton("song")}
            aria-expanded={openPanel === "song"}
            onClick={() => toggle("song")}
            data-tip="Song mode"
          >
            <Icon name="music" /> <span className="btn-label">Song</span>
          </button>
        </div>

        <button
          className={`btn tool record tip${recording ? " live" : ""}`}
          onClick={onRecordClick}
          aria-pressed={recording}
          aria-label={recording ? "Stop and save recording" : "Record audio"}
          data-tip={recording ? "Stop and save recording" : "Record audio"}
        >
          <span className={`rec-dot${recording ? " live" : ""}`} />
          {recording && recordingStartedAt ? <RecordingClock startedAt={recordingStartedAt} /> : <span className="btn-label">Record</span>}
        </button>

        <div className="tool-group" role="group" aria-label="Display and room">
          <button
            className={toolButton("theme")}
            aria-expanded={openPanel === "theme"}
            onClick={() => toggle("theme")}
            data-tip="Colors"
          >
            <Icon name="palette" /> <span className="btn-label">Colors</span>
          </button>
          {isAdmin && (
            <button
              className={toolButton("settings")}
              aria-expanded={openPanel === "settings"}
              onClick={() => toggle("settings")}
              data-tip="Room settings"
            >
              <Icon name="sliders" /> <span className="btn-label">Settings</span>
            </button>
          )}
        </div>
      </div>

      <div className="topbar-right">
        <div className="readouts" aria-label="Input status">
          <span
            className="readout"
            title={`Letter keys play octave ${qwertyOctave} (C${qwertyOctave}-B${qwertyOctave}). Press 0-8 to switch, Shift for sharps.`}
          >
            <span className="readout-label">Oct</span>
            <span className="readout-value">{qwertyOctave}</span>
          </span>
          <span
            className={`readout${midiDevices.length > 0 ? " on" : ""}`}
            title={
              midiDevices.length > 0
                ? `MIDI connected: ${midiDevices.join(", ")}`
                : "No MIDI device detected (Chrome, Edge, Opera and Safari only)"
            }
          >
            <span className="led" aria-hidden="true" />
            <span className="readout-label">Midi</span>
            <span className="sr-only">
              {midiDevices.length > 0 ? `connected: ${midiDevices.join(", ")}` : "not connected"}
            </span>
          </span>
          <span className={`readout${pedalDown ? " on" : ""}`} title="Sustain pedal">
            <span className="led" aria-hidden="true" />
            <span className="readout-label">Ped</span>
            <span className="sr-only">{pedalDown ? "down" : "up"}</span>
          </span>
        </div>
        <span
          className="tooltip-wrap"
          data-tip={
            roomFull
              ? "The room is full, no one else can join right now"
              : "Copy an invite link to this room"
          }
        >
          <button className="btn ghost share" onClick={() => void copyRoomLink()} disabled={roomFull}>
            <Icon name="link" /> <span className="btn-label">Share</span>
          </button>
        </span>
        {room?.chatEnabled && (
          <button
            className={`btn ghost icon-only tip${chatVisible ? " selected" : ""}`}
            onClick={toggleChat}
            aria-pressed={chatVisible}
            data-tip={chatVisible ? "Close chat" : "Chat"}
            data-tip-align="end"
          >
            <Icon name="chat" /> <span className="btn-label">Chat</span>
            {unread > 0 && <span className="badge">{unread}</span>}
          </button>
        )}
      </div>
    </header>
  );
}
