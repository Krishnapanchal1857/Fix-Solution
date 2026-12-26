"use client";

import { useEffect, useState } from "react";
import { KeyRound, LoaderCircle, Phone, Save, Trash2, User, X } from "lucide-react";
import {
  apiFetch,
  ApiError,
} from "@/lib/client";
import type {
  PhoneStartResponse,
  PhoneVerifyResponse,
  PublicUser,
  SessionResponse,
} from "@/lib/api-types";

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

export function ProfilePanel({
  session,
  onClose,
  onUserChange,
  onDataDeleted,
}: {
  session: SessionResponse;
  onClose: () => void;
  onUserChange: (user: PublicUser) => void;
  onDataDeleted: () => void;
}) {
  const { user, capabilities } = session;
  const [name, setName] = useState(user.displayName ?? "");
  const [nameBusy, setNameBusy] = useState(false);
  const [nameMsg, setNameMsg] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState<string | null>(null);

  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [startResult, setStartResult] = useState<PhoneStartResponse | null>(null);
  const [phoneBusy, setPhoneBusy] = useState<"start" | "verify" | null>(null);
  const [phoneErr, setPhoneErr] = useState<string | null>(null);
  const [phoneMsg, setPhoneMsg] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function cleanedPhone(): string {
    return phone.replace(/[\s\-()]/g, "");
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    setNameErr(null);
    setNameMsg(null);
    if (name.trim().length > 60) {
      setNameErr("Keep the display name to 60 characters or fewer.");
      return;
    }
    setNameBusy(true);
    try {
      const res = await apiFetch<{ user: PublicUser | null }>("/api/session", {
        method: "PATCH",
        body: JSON.stringify({ displayName: name.trim() ? name.trim() : null }),
      });
      if (res.user) onUserChange(res.user);
      setNameMsg(res.user?.displayName ? "Display name saved." : "Display name removed.");
    } catch (error) {
      setNameErr(messageOf(error));
    } finally {
      setNameBusy(false);
    }
  }

  async function startPhone() {
    setPhoneErr(null);
    setPhoneMsg(null);
    const value = cleanedPhone();
    if (!/^\+?[1-9]\d{9,14}$/.test(value)) {
      setPhoneErr("Enter a mobile number with country code, for example +919876543210.");
      return;
    }
    setPhoneBusy("start");
    try {
      const res = await apiFetch<PhoneStartResponse>("/api/session/phone/start", {
        method: "POST",
        body: JSON.stringify({ phone: value }),
      });
      setStartResult(res);
      setCode("");
    } catch (error) {
      setPhoneErr(messageOf(error));
    } finally {
      setPhoneBusy(null);
    }
  }

  async function verifyPhone(e: React.FormEvent) {
    e.preventDefault();
    setPhoneErr(null);
    setPhoneMsg(null);
    if (!/^\d{4,8}$/.test(code.trim())) {
      setPhoneErr("Enter the numeric code from the mock provider.");
      return;
    }
    setPhoneBusy("verify");
    try {
      const res = await apiFetch<PhoneVerifyResponse>("/api/session/phone/verify", {
        method: "POST",
        body: JSON.stringify({ phone: cleanedPhone(), code: code.trim() }),
      });
      onUserChange(res.user);
      setPhoneMsg(res.notice);
      setStartResult(null);
      setCode("");
      setPhone("");
    } catch (error) {
      setPhoneErr(messageOf(error));
    } finally {
      setPhoneBusy(null);
    }
  }

  async function deleteEverything() {
    setDeleteErr(null);
    setDeleteBusy(true);
    try {
      await apiFetch<{ ok: true; deletedCases: number }>("/api/session", { method: "DELETE" });
      onDataDeleted();
    } catch (error) {
      setDeleteErr(messageOf(error));
      setDeleteBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-3 pt-[6vh] backdrop-blur-sm sm:p-6"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-heading"
        className="panel reveal w-full max-w-[620px] bg-surface shadow-[var(--shadow)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <div className="eyebrow mb-0.5">Guest session</div>
            <h2 id="profile-heading" className="display m-0 text-[26px] leading-tight text-ink">
              Profile, phone check &amp; privacy
            </h2>
          </div>
          <button type="button" className="btn btn-sm btn-ghost px-2" onClick={onClose} aria-label="Close profile and privacy" autoFocus>
            <X aria-hidden size={17} />
          </button>
        </div>

        <div className="space-y-5 px-5 py-5">
          {/* Display name */}
          <section aria-labelledby="profile-name-heading">
            <h3 id="profile-name-heading" className="m-0 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <User aria-hidden size={15} className="text-soft" /> Display name
            </h3>
            <p className="mt-1 mb-2.5 text-[12.5px] leading-relaxed text-muted">
              Optional and unverified. It is only a label for your own cases — not an account, and never identity verification.
            </p>
            <form onSubmit={saveName} className="flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1">
                <label htmlFor="profile-name" className="sr-only">Display name</label>
                <input
                  id="profile-name"
                  className="field"
                  value={name}
                  maxLength={60}
                  disabled={nameBusy}
                  placeholder="e.g. Asha"
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <button type="submit" className="btn" disabled={nameBusy}>
                {nameBusy ? <LoaderCircle aria-hidden size={15} className="animate-spin" /> : <Save aria-hidden size={15} />} Save
              </button>
            </form>
            {nameErr && <p role="alert" className="mt-2 mb-0 text-[12.5px] text-amber">{nameErr}</p>}
            {nameMsg && <p role="status" className="mt-2 mb-0 text-[12.5px] text-teal">{nameMsg}</p>}
          </section>

          {/* Phone */}
          <section aria-labelledby="profile-phone-heading" className="border-t border-line pt-4">
            <h3 id="profile-phone-heading" className="m-0 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Phone aria-hidden size={15} className="text-soft" /> Phone verification <span className="tag">optional</span>
            </h3>
            {user.phoneVerified ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tag tag-teal">Phone check completed · development mock</span>
                  <span className="font-mono text-[12.5px] text-ink">{user.phoneMasked ?? "number hidden"}</span>
                </div>
                <p className="m-0 text-[12.5px] leading-relaxed text-muted">
                  This confirms control of the number through the non-production mock only. It says nothing about your identity, and the raw number is not stored — only a keyed hash and this masked label.
                </p>
              </div>
            ) : (
              <>
                <p className="mt-1 mb-2.5 text-[12.5px] leading-relaxed text-muted">
                  Optional. A phone check confirms control of the number only — not who you are. {capabilities.phoneVerification.available
                    ? "This build has no SMS provider: the development mock shows the code here and sends nothing."
                    : capabilities.phoneVerification.reason}
                </p>
                {capabilities.phoneVerification.available && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-[200px] flex-1">
                        <label htmlFor="profile-phone" className="eyebrow mb-1 block">Mobile number with country code</label>
                        <input
                          id="profile-phone"
                          className="field"
                          inputMode="tel"
                          autoComplete="off"
                          value={phone}
                          disabled={phoneBusy !== null}
                          placeholder="+919876543210"
                          onChange={(e) => setPhone(e.target.value)}
                        />
                      </div>
                      <button type="button" className="btn" onClick={startPhone} disabled={phoneBusy !== null}>
                        {phoneBusy === "start" ? <LoaderCircle aria-hidden size={15} className="animate-spin" /> : <KeyRound aria-hidden size={15} />}
                        Send mock code
                      </button>
                    </div>
                    {startResult && (
                      <div className="rounded-xl border border-amber/40 bg-[var(--amber-soft)] px-3 py-2.5 text-[12.5px] leading-relaxed text-soft">
                        <p className="m-0">{startResult.notice}</p>
                        <p className="m-0 mt-1">
                          Target: <span className="font-mono text-ink">{startResult.masked}</span> · expires in {Math.round(startResult.expiresInSeconds / 60)} min
                        </p>
                        {startResult.devCode && (
                          <p className="m-0 mt-1">
                            Development mock code: <strong className="font-mono text-[14px] tracking-[0.18em] text-ink" data-testid="mock-otp">{startResult.devCode}</strong>
                          </p>
                        )}
                        <form onSubmit={verifyPhone} className="mt-2.5 flex flex-wrap items-end gap-2">
                          <div>
                            <label htmlFor="profile-code" className="eyebrow mb-1 block">Code</label>
                            <input
                              id="profile-code"
                              className="field w-[150px] font-mono tracking-[0.14em]"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              value={code}
                              disabled={phoneBusy !== null}
                              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
                              placeholder="000000"
                            />
                          </div>
                          <button type="submit" className="btn btn-primary" disabled={phoneBusy !== null || code.trim().length < 4}>
                            {phoneBusy === "verify" ? <LoaderCircle aria-hidden size={15} className="animate-spin" /> : null}
                            Verify phone
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            {phoneErr && <p role="alert" className="mt-2 mb-0 text-[12.5px] text-amber">{phoneErr}</p>}
            {phoneMsg && <p role="status" className="mt-2 mb-0 text-[12.5px] leading-relaxed text-teal">{phoneMsg}</p>}
          </section>

          {/* Delete all */}
          <section aria-labelledby="profile-delete-heading" className="rounded-xl border border-line bg-bg-elev px-3.5 py-3">
            <h3 id="profile-delete-heading" className="m-0 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Trash2 aria-hidden size={15} className="text-soft" /> Delete all my data
            </h3>
            <p className="mt-1 mb-2.5 text-[12.5px] leading-relaxed text-muted">
              Deletes every case in this guest session — states, timelines, drafts, attachments, approvals and review links — and clears the session cookie. This cannot be undone.
            </p>
            {!confirmDelete ? (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmDelete(true)} data-testid="delete-all-start">
                <Trash2 aria-hidden size={14} /> Delete everything in this session
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-sm btn-danger" onClick={deleteEverything} disabled={deleteBusy} data-testid="delete-all-confirm">
                  {deleteBusy ? <LoaderCircle aria-hidden size={14} className="animate-spin" /> : <Trash2 aria-hidden size={14} />}
                  {deleteBusy ? "Deleting…" : "Yes, delete all my data"}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmDelete(false)} disabled={deleteBusy}>
                  Cancel
                </button>
              </div>
            )}
            {deleteErr && <p role="alert" className="mt-2 mb-0 text-[12.5px] text-amber">{deleteErr}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
