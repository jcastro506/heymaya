"use client";
import { useState } from "react";
import { recordPitchOpened } from "@/lib/pitchOpened";

const blankGmail = "https://mail.google.com/mail/?view=cm&fs=1";

/** No address, draft, token or subject ever becomes a webmail query string.
 * The system mail handler can prefill the reviewed draft after a tap. */
export function mailLink(to: string, subject: string, body: string): string | null {
  if (
    !/^[a-z0-9+._-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(to) ||
    /[\r\n\u2028\u2029]/.test(subject) ||
    !subject.trim() ||
    !body.trim()
  )
    return null;
  try {
    const link =
      "mailto:" +
      encodeURIComponent(to).replace(/%40/g, "@") +
      "?subject=" +
      encodeURIComponent(subject) +
      "&body=" +
      encodeURIComponent(body);
    return link.length <= 2000 ? link : null;
  } catch {
    return null;
  }
}

export function OpenInGmail({ to, subject, body, code }: { to: string; subject: string; body: string; code: string }) {
  const [title, setTitle] = useState(subject);
  const [text, setText] = useState(body);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = !!text.trim() && !!title.trim() && !busy;

  async function handoff() {
    if (!ready) return;
    const link = mailLink(to, title, text);
    if (!link) {
      setNote("This draft won’t fit in an email link. Copy it into your email app.");
      return;
    }
    setBusy(true);
    setNote("Checking the draft…");
    try {
      if (!(await recordPitchOpened(code))) {
        setNote("Couldn't verify this draft. Check your connection or ask Maya for a fresh link.");
        return;
      }
      setNote("If nothing opens, copy the text into your email app. You choose when to send.");
      window.location.assign(link);
    } catch {
      setNote("Couldn't open a mail app. Copy the text into Gmail instead.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNote(label + " copied. You can paste it into your email app.");
    } catch {
      setNote("Select the text and copy it manually.");
    }
  }

  return (
    <>
      <div className="send-card">
        <div className="send-row">
          <span>To</span>
          <strong>{to}</strong>
          <button type="button" className="send-copy" onClick={() => void copy(to, "Address")}>
            Copy address
          </button>
        </div>
        <label>
          Subject
          <input disabled={busy} maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <button type="button" className="send-copy" onClick={() => void copy(title, "Subject")}>
          Copy subject
        </button>
        <label>
          Message
          <textarea disabled={busy} maxLength={12000} value={text} onChange={(e) => setText(e.target.value)} rows={10} />
        </label>
        <button type="button" className="send-copy send-copy-wide" onClick={() => void copy(text, "Message")}>
          Copy message
        </button>
      </div>
      <p className="send-foot">
        Edits stay here until you copy or open the draft. Your mail app opens Gmail if it’s your default. Prefer Gmail in a
        browser? Open a blank draft and paste the details.
      </p>
      <div className="send-buttons">
        <button type="button" disabled={!ready} className="send-primary" onClick={() => void handoff()}>
          Open email draft
        </button>
        <a className="send-secondary" href={blankGmail} target="_blank" rel="noreferrer">
          Open blank Gmail
        </a>
      </div>
      <p className="send-help" role="status">
        {note}
      </p>
    </>
  );
}
