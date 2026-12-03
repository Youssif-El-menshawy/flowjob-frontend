import { useState, type FormEvent } from 'react';
import { ApiError } from '@/shared/api/client';
import { useRequestGmailAccess } from '@/shared/api/queries';
import type { GmailAccess } from '@/shared/api/types';
import { fmtDate } from '@/shared/lib/utils';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Field';
import { Modal, useToast } from '@/shared/ui/Overlay';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Gmail is invite-only while FlowJob's Google app is in testing: Google only lets approved accounts connect.
 * The user says which Gmail address to approve; the team gets an email and adds it by hand.
 */
function GmailAccessDialog({ open, onClose, access }: { open: boolean; onClose: () => void; access: GmailAccess }) {
  const toast = useToast();
  const request = useRequestGmailAccess();
  const pending = access.request?.status === 'pending' ? access.request : null;
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState(pending?.email ?? '');
  const [error, setError] = useState<string | undefined>();
  const showForm = !pending || editing;

  const close = () => {
    setEditing(false);
    setError(undefined);
    onClose();
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const value = email.trim();
    if (!EMAIL.test(value)) {
      setError('Enter the Gmail address you want to connect.');
      return;
    }
    request.mutate(
      { email: value },
      {
        onSuccess: () => {
          setEditing(false);
          setError(undefined);
          toast({ text: 'Request sent. We will email you when Gmail is ready.' });
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not send the request. Try again.'),
      },
    );
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={showForm ? 'Request Gmail access' : 'Gmail access requested'}
      footer={
        showForm ? (
          <>
            <Button variant="secondary" onClick={pending ? () => setEditing(false) : close}>
              Cancel
            </Button>
            <Button type="submit" form="gmail-access-form" loading={request.isPending}>
              Send request
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Change address
            </Button>
            <Button onClick={close}>Done</Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4 text-[15px] leading-relaxed text-soft">
        {showForm ? (
          <>
            <p>
              While FlowJob is in testing, Google only lets approved accounts connect Gmail. Tell us which address
              to approve and we will email you when it is ready, usually within a day.
            </p>
            <form id="gmail-access-form" onSubmit={submit} noValidate>
              <Input
                label="Gmail address"
                type="email"
                autoComplete="email"
                placeholder="you@gmail.com"
                value={email}
                error={error}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(undefined);
                }}
              />
            </form>
            <p className="text-[13px]">Everything else in FlowJob works without Gmail.</p>
          </>
        ) : (
          <>
            <p>
              We asked to approve <strong className="font-semibold text-ink">{pending!.email}</strong>
              {pending!.requestedAt ? ` on ${fmtDate(pending!.requestedAt, true)}` : ''}. We will email you when it is
              ready, usually within a day.
            </p>
            <p>Then come back here and click Connect Gmail.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Shown before Google OAuth so the user knows what access and analysis they are agreeing to. */
export function GmailConnectDialog({
  open,
  onClose,
  onContinue,
  loading,
  reconnect = false,
  access,
}: {
  open: boolean;
  onClose: () => void;
  onContinue: () => void;
  loading?: boolean;
  reconnect?: boolean;
  /** When the account is not approved yet, the dialog asks for access instead of going to Google. */
  access?: GmailAccess;
}) {
  if (!reconnect && access && !access.approved) return <GmailAccessDialog open={open} onClose={onClose} access={access} />;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={reconnect ? 'Reconnect Gmail' : 'Connect Gmail'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onContinue} loading={loading}>
            Continue to Google
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-soft">
        <p>
          FlowJob gets <strong className="font-semibold text-ink">read-only</strong> access to your Gmail. It
          looks for recruitment emails from the last 30 days, then checks again every few hours while FlowJob is
          running.
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Likely recruitment emails are analysed with OpenAI after contact details, quoted replies and
            signatures are removed. Attachments are never read.
          </li>
          <li>Clear applications are added for you. Anything uncertain, and every status change, waits for your review.</li>
          <li>FlowJob keeps only short excerpts and dates, never whole emails.</li>
          <li>
            Disconnect at any time to erase the Gmail data, including suggestions you dismissed. Your applications
            stay. If you connected before, dismissed suggestions may appear again.
          </li>
        </ul>
      </div>
    </Modal>
  );
}
