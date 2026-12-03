import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityEvent, Application, ApplicationStatus, GmailStatus, MatchResult } from '@/shared/api/types';
import { STATUSES } from '@/shared/api/types';

// Mutable query-hook results, configured per test. Mocking the query module keeps the
// Dashboard pure-render so we can prove it never crashes on real-shaped application data.
const completeProfile = {
  fullName: 'A', email: 'a@x.com', phone: '', location: 'NYC', links: [], summary: 'x'.repeat(40),
  experience: [{ id: '0' }], education: [{ id: '0' }], projects: [], skills: ['a', 'b', 'c', 'd'], languages: '',
};

type Q<T> = { data: T | undefined; isLoading?: boolean; isError?: boolean; isFetching?: boolean; refetch?: () => void };

const mocks = vi.hoisted(() => ({
  apps: { data: [], isLoading: false, isError: false } as Q<Application[]>,
  cvs: { data: [{ id: 'cv1', name: 'My CV' }] } as Q<{ id: string; name: string }[]>,
  matches: { data: [] } as Q<MatchResult[]>,
  gmail: { data: undefined } as Q<GmailStatus>,
  profile: { data: undefined as unknown, isLoading: false },
  importStatus: { data: undefined as { available: boolean } | undefined },
  startOAuth: vi.fn(),
  sync: vi.fn(),
}));

vi.mock('@/shared/api/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/api/queries')>()),
  useApplications: () => ({ refetch: vi.fn(), ...mocks.apps }),
  useCvs: () => ({ refetch: vi.fn(), ...mocks.cvs }),
  useMatches: () => ({ refetch: vi.fn(), ...mocks.matches }),
  useGmail: () => ({ refetch: vi.fn(), ...mocks.gmail }),
  useProfile: () => mocks.profile,
  useProfileImportStatus: () => mocks.importStatus,
  useStartGmailOAuth: () => ({ mutate: mocks.startOAuth, isPending: false }),
  useSyncGmail: () => ({ mutate: mocks.sync, isPending: false }),
}));
vi.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ user: { name: 'Test User' } }) }));

import DashboardPage from './DashboardPage';
import { goTo } from '@/features/applications/gmail/useGmailOAuth';
import { ToastProvider } from '@/shared/ui/Overlay';

/** Minimal application exactly as the REAL API returns it — crucially without the mock-only
 *  `history`/`suggestion` keys, and often without optional fields. This is the shape that
 *  previously crashed the dashboard. */
function realApp(over: Partial<Application> = {}): Application {
  return {
    id: Math.random().toString(36).slice(2),
    company: 'Acme',
    jobTitle: 'Engineer',
    status: 'Applied',
    updatedAt: '2026-02-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    ...over,
  } as Application;
}

const event = (over: Partial<ActivityEvent>): ActivityEvent => ({
  id: Math.random().toString(36).slice(2),
  eventType: 'interview_invitation',
  occurredAt: '2026-01-10T09:00:00Z',
  corrected: false,
  ...over,
});

const inDays = (n: number, hour = 14) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const dateInDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function gmailStatus(over: Partial<GmailStatus> = {}, sync: Partial<NonNullable<GmailStatus['sync']>> = {}): GmailStatus {
  return {
    available: true,
    pendingReviewCount: 0,
    connection: { state: 'active', email: 'me@gmail.com' },
    sync: {
      running: false, phase: 'incremental', caughtUp: true, remaining: 0, failed: 0, processed: 10,
      lastSuccessAt: null, needsAttention: null, error: null, retryAt: null, ...sync,
    },
    ...over,
  };
}

const match = (over: Partial<MatchResult> = {}): MatchResult => ({
  id: 'm1', cvId: 'cv1', cvName: 'My CV', jobTitle: 'Frontend Engineer', company: 'Globex', jobText: '',
  score: 82, verdict: 'Strong match', summary: 'Your CV clearly shows React and TypeScript.', strengths: [], gaps: [],
  createdAt: '2026-02-01T00:00:00Z', ...over,
});

function renderDashboard(state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname: '/app', state }]}>
        <ToastProvider>
          <DashboardPage />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The header's action area (Gmail action + Check a job match). */
const header = () => screen.getByRole('banner');

beforeEach(() => {
  mocks.apps = { data: [], isLoading: false, isError: false };
  mocks.cvs = { data: [{ id: 'cv1', name: 'My CV' }] };
  mocks.matches = { data: [] };
  mocks.gmail = { data: { available: true, pendingReviewCount: 0, connection: { state: 'not_connected' }, sync: null } };
  mocks.profile = { data: undefined, isLoading: false };
  mocks.importStatus = { data: undefined };
  mocks.startOAuth.mockReset();
  mocks.sync.mockReset();
  vi.spyOn(goTo, 'assign').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('DashboardPage (regression: must never blank-crash)', () => {
  it('renders with zero applications', () => {
    const { container } = renderDashboard();
    expect(container.textContent).toContain('Test'); // greeting header always present
  });

  it('renders with one application that omits history/suggestion and optional fields', () => {
    mocks.apps = { data: [realApp()], isLoading: false, isError: false };
    const { container } = renderDashboard();
    // Previously threw "Cannot read properties of undefined (reading 'length')".
    expect(container.textContent).toContain('application');
  });

  it('renders with multiple applications across every supported status', () => {
    mocks.apps = { data: STATUSES.map((s: ApplicationStatus) => realApp({ status: s })), isLoading: false };
    renderDashboard();
    expect(screen.getByRole('heading', { name: /Application overview/ })).toBeVisible();
  });

  it('renders applications missing dates, notes and linked CVs', () => {
    mocks.apps = {
      data: [
        realApp({ status: 'Interview', dateApplied: undefined, notes: undefined, cvId: undefined }),
        realApp({ status: 'Offer' }),
      ],
      isLoading: false,
    };
    expect(() => renderDashboard()).not.toThrow();
  });

  it('renders during the loading state without claiming counts', () => {
    mocks.apps = { data: undefined, isLoading: true };
    renderDashboard();
    expect(screen.getByText('Loading your applications…')).toBeVisible();
    expect(screen.queryByText(/active application/)).not.toBeInTheDocument();
  });

  it('shows an error with Retry instead of onboarding when applications fail to load', () => {
    const refetch = vi.fn();
    mocks.apps = { data: undefined, isLoading: false, isError: true, refetch };
    renderDashboard();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your applications and CVs.');
    expect(screen.queryByText('Your setup progress')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('removes the generic "How FlowJob helps" card', () => {
    mocks.cvs = { data: [] };
    renderDashboard();
    expect(screen.getByText('Your setup progress')).toBeVisible();
    expect(screen.queryByText('How FlowJob helps')).not.toBeInTheDocument();
  });
});

const nextStep = () => screen.getByRole('article', { name: 'Your next step' });
const progressCard = () => screen.getByText('Your setup progress').closest('section')!;
const comingUp = () => screen.getByText('Coming up next').closest('section')!;
const links = (el: HTMLElement) => within(el).getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')]);
const progressItems = () => within(progressCard()).getAllByRole('listitem').map((li) => li.textContent);

describe('Dashboard setup before the first application (next step follows saved data)', () => {
  beforeEach(() => {
    mocks.apps = { data: [], isLoading: false, isError: false };
    mocks.cvs = { data: [] };
    mocks.matches = { data: [] };
    mocks.importStatus = { data: { available: true } };
  });

  it('1. no Profile: Import CV or Complete manually', () => {
    mocks.profile = { data: { ...completeProfile, summary: '', skills: [] }, isLoading: false };
    renderDashboard();
    const card = nextStep();
    expect(within(card).getByRole('heading', { name: 'Set up your profile' })).toBeVisible();
    expect(card).toHaveTextContent('Step 1 of 4');
    expect(card).toHaveTextContent('Still missing: Summary, Skills.');
    expect(links(card)).toEqual([['Import CV', '/app/profile/import'], ['Complete manually', '/app/profile']]);
    expect(within(progressCard()).getByText('0 of 4 completed')).toBeVisible();
    expect(within(progressCard()).getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute('aria-valuenow', '0');
    expect(progressItems()).toEqual(['1Set up your profileNext', '2Create your CV', '3Check a job match', '4Add an application']);
    expect(comingUp()).toHaveTextContent('Create your CV');
    expect(links(comingUp())).toEqual([['Open CV builder', '/app/cv-builder']]);
  });

  it('1. no Profile, import already used: only completing it manually', () => {
    mocks.importStatus = { data: { available: false } };
    renderDashboard();
    expect(links(nextStep())).toEqual([['Complete my profile', '/app/profile']]);
  });

  it('2. Profile ready: Create CV, with the Profile step completed (green check, no strikethrough)', () => {
    mocks.profile = { data: completeProfile, isLoading: false };
    renderDashboard();
    expect(within(nextStep()).getByRole('heading', { name: 'Create your CV' })).toBeVisible();
    expect(nextStep()).toHaveTextContent('Step 2 of 4');
    expect(links(nextStep())).toEqual([['Create my CV', '/app/cv-builder']]);
    expect(within(progressCard()).getByText('1 of 4 completed')).toBeVisible();
    expect(within(progressCard()).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    const done = within(progressCard()).getAllByRole('listitem')[0];
    expect(done).toHaveTextContent('Set up your profile (completed)');
    expect(done.querySelector('svg')).not.toBeNull();
    expect(progressCard().querySelector('.line-through')).toBeNull();
    expect(comingUp()).toHaveTextContent('Check a job match');
  });

  it('3. CV created: Check job match', () => {
    mocks.profile = { data: completeProfile, isLoading: false };
    mocks.cvs = { data: [{ id: 'cv1', name: 'My CV' }] };
    renderDashboard();
    expect(within(nextStep()).getByRole('heading', { name: 'Check a job match' })).toBeVisible();
    expect(links(nextStep())).toEqual([['Check a job', '/app/match']]);
    expect(within(progressCard()).getByText('2 of 4 completed')).toBeVisible();
    expect(comingUp()).toHaveTextContent('Add an application');
  });

  it('4. match completed: Add application, prefilled from the latest match', () => {
    mocks.profile = { data: completeProfile, isLoading: false };
    mocks.cvs = { data: [{ id: 'cv1', name: 'My CV' }] };
    mocks.matches = { data: [match()] };
    renderDashboard();
    const card = nextStep();
    expect(within(card).getByRole('heading', { name: 'Add an application' })).toBeVisible();
    expect(card).toHaveTextContent('Applied for Frontend Engineer at Globex?');
    expect(links(card)).toEqual([['Add application', '/app/applications/new?company=Globex&jobTitle=Frontend+Engineer']]);
    expect(within(progressCard()).getByText('3 of 4 completed')).toBeVisible();
    expect(comingUp()).toHaveTextContent('Your activity dashboard');
    expect(links(comingUp())).toEqual([['Open Applications', '/app/applications']]);
  });

  it('highlights the first unfinished step when steps are done out of order', () => {
    mocks.profile = { data: { ...completeProfile, skills: [] }, isLoading: false };
    mocks.cvs = { data: [{ id: 'cv1', name: 'My CV' }] };
    renderDashboard();
    expect(within(nextStep()).getByRole('heading', { name: 'Set up your profile' })).toBeVisible();
    expect(within(progressCard()).getByText('1 of 4 completed')).toBeVisible();
    expect(comingUp()).toHaveTextContent('Check a job match'); // the CV is already done
  });

  it('5. once applications exist: the existing activity Dashboard, even without a CV', () => {
    mocks.apps = { data: [realApp()], isLoading: false, isError: false };
    renderDashboard();
    expect(screen.getByRole('heading', { name: /Application overview/ })).toBeVisible();
    expect(screen.queryByText('Your setup progress')).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Your next step' })).not.toBeInTheDocument();
  });

  it('waits for the saved profile instead of briefly showing it as incomplete', () => {
    mocks.cvs = { data: [] };
    mocks.profile = { data: undefined, isLoading: true };
    renderDashboard();
    expect(screen.queryByText('Set up your profile')).not.toBeInTheDocument();
  });

  it('after a Profile import, recommends creating the original CV from the Profile', () => {
    mocks.cvs = { data: [] };
    mocks.profile = { data: completeProfile, isLoading: false };
    renderDashboard({ profileImported: true });
    const saved = screen.getByText('Your Profile is saved.').closest('[role="status"]')!;
    expect(saved).toHaveTextContent('Next, create your original CV from it');
    expect(within(saved as HTMLElement).getByRole('link', { name: 'Create my CV from my Profile' }))
      .toHaveAttribute('href', '/app/cv-builder');
    fireEvent.click(within(saved as HTMLElement).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Your Profile is saved.')).not.toBeInTheDocument();
  });

  it('after a Profile import with existing CVs, says they were not changed', () => {
    mocks.cvs = { data: [{ id: 'cv1', name: 'My CV' }] };
    mocks.profile = { data: completeProfile, isLoading: false };
    renderDashboard({ profileImported: true });
    expect(screen.getByText(/Your existing CVs and tailored CVs were not changed/)).toBeVisible();
    expect(screen.queryByText('Your Profile is saved.')).toBeVisible();
  });
});

describe('Dashboard header and overview', () => {
  beforeEach(() => {
    mocks.apps = {
      data: [
        realApp({ status: 'Saved' }),
        realApp({ status: 'Applied' }),
        realApp({ status: 'Applied' }),
        realApp({ status: 'Interview' }),
        realApp({ status: 'Offer' }),
        realApp({ status: 'Rejected' }),
        realApp({ status: 'Rejected' }),
        realApp({ status: 'Withdrawn' }),
      ],
      isLoading: false,
    };
  });

  it('greets the user and summarises accurate counts with both primary actions', () => {
    renderDashboard();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Good (morning|afternoon|evening), Test\./);
    expect(screen.getByText('5 active applications · 1 at interview · 1 offer.')).toBeVisible();
    expect(within(header()).getByRole('button', { name: 'Connect Gmail' })).toBeVisible(); // replaces Add application
    expect(screen.queryByRole('link', { name: 'Add application' })).not.toBeInTheDocument();
    expect(within(header()).getByRole('link', { name: 'Check a job match' })).toHaveAttribute('href', '/app/match');
  });

  it('shows one compact summary tile per status with real counts and an active/closed summary', () => {
    renderDashboard();
    const expected: Record<ApplicationStatus, string> = {
      Saved: 'Saved: 1 application',
      Applied: 'Applied: 2 applications',
      Interview: 'Interview: 1 application',
      Offer: 'Offer: 1 application',
      Rejected: 'Rejected: 2 applications',
      Withdrawn: 'Withdrawn: 1 application',
    };
    for (const s of STATUSES) {
      const tile = screen.getByRole('link', { name: expected[s] });
      expect(tile).toHaveAttribute('href', `/app/applications?status=${s}`);
      expect(tile).not.toHaveAttribute('style'); // no decorative heights that could misrepresent counts
    }
    expect(screen.getByText('8 applications · 5 active · 3 closed')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open board' })).toHaveAttribute('href', '/app/applications');
  });

  it('lists recent applications as accessible links with employer, title, date and status', () => {
    mocks.apps = {
      data: [realApp({ id: 'a1', company: 'Initech', jobTitle: 'Designer', dateApplied: '2026-03-04', status: 'Interview' })],
      isLoading: false,
    };
    renderDashboard();
    const row = screen.getByRole('link', { name: /Initech/ });
    expect(row).toHaveAttribute('href', '/app/applications/a1');
    expect(row).toHaveTextContent('Designer');
    expect(row).toHaveTextContent('Applied 4 Mar');
    expect(row).toHaveTextContent('Interview');
    expect(screen.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/app/applications');
  });
});

describe('Dashboard header Gmail action', () => {
  beforeEach(() => {
    mocks.apps = { data: [realApp()], isLoading: false };
  });

  it('has no Gmail banner: Gmail is one header action next to Check a job match', () => {
    mocks.gmail = { data: gmailStatus({ pendingReviewCount: 2 }) };
    renderDashboard();
    expect(screen.queryByRole('region', { name: 'Gmail' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Gmail updates? to review/)).not.toBeInTheDocument();
    const links = within(header()).getAllByRole('link').map((l) => l.textContent);
    expect(links).toEqual(['Review emails (2)', 'Check a job match']);
  });

  it('Connect Gmail opens the existing consent dialog and OAuth start', () => {
    mocks.startOAuth.mockImplementation((_mode, opts) => opts.onSuccess({ authorizationUrl: 'https://accounts.google.com/x' }));
    renderDashboard();
    expect(screen.getAllByRole('button', { name: 'Connect Gmail' })).toHaveLength(1);
    fireEvent.click(within(header()).getByRole('button', { name: 'Connect Gmail' }));
    const dialog = screen.getByRole('dialog', { name: 'Connect Gmail' });
    expect(within(dialog).getByText(/read-only/)).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue to Google' }));
    expect(mocks.startOAuth).toHaveBeenCalledWith('connect', expect.anything());
    expect(goTo.assign).toHaveBeenCalledWith('https://accounts.google.com/x');
  });

  it('falls back to Add application when Gmail is not configured on the server', () => {
    mocks.gmail = { data: { available: false, pendingReviewCount: 0, connection: { state: 'not_connected' }, sync: null } };
    renderDashboard();
    expect(within(header()).getByRole('link', { name: 'Add application' })).toHaveAttribute('href', '/app/applications/new');
    expect(header()).not.toHaveTextContent(/Gmail/);
    expect(screen.getByText('Follow-up dates you set on your applications will appear here.')).toBeVisible();
  });

  it('Sync Gmail starts the existing sync when connected with nothing pending', () => {
    mocks.gmail = { data: gmailStatus() };
    renderDashboard();
    fireEvent.click(within(header()).getByRole('button', { name: 'Sync Gmail' }));
    expect(mocks.sync).toHaveBeenCalledWith(false, expect.anything());
  });

  it('shows only a disabled Syncing… button while syncing, with no progress line under the greeting', () => {
    mocks.gmail = { data: gmailStatus({ pendingReviewCount: 4 }, { running: true, phase: 'backfill', caughtUp: false, remaining: 12 }) };
    renderDashboard();
    expect(within(header()).getByRole('button', { name: 'Syncing…' })).toBeDisabled();
    expect(header()).not.toHaveTextContent(/Checking|to go/);
  });

  it('links Review emails (N) to Applications when reviews are pending', () => {
    mocks.gmail = { data: gmailStatus({ pendingReviewCount: 3 }) };
    renderDashboard();
    expect(within(header()).getByRole('link', { name: 'Review emails (3)' })).toHaveAttribute('href', '/app/applications');
  });

  it('shows Manage Gmail with the backend message when sync has a problem', () => {
    mocks.gmail = {
      data: gmailStatus({}, { error: { code: 'gmail_unavailable', message: 'Gmail is temporarily unavailable.' }, failed: 2 }),
    };
    renderDashboard();
    expect(within(header()).getByRole('link', { name: 'Manage Gmail' })).toHaveAttribute('href', '/app/settings');
    expect(within(header()).getByText('Gmail is temporarily unavailable.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sync Gmail' })).not.toBeInTheDocument();
  });

  it('shows Manage Gmail when the Gmail status cannot be loaded', () => {
    mocks.gmail = { data: undefined, isError: true };
    renderDashboard();
    expect(within(header()).getByRole('link', { name: 'Manage Gmail' })).toBeVisible();
    expect(within(header()).getByText('Could not load Gmail status.')).toBeVisible();
  });

  it('reconnects through the same dialog in reconnect mode when access expired', () => {
    mocks.gmail = { data: gmailStatus({ connection: { state: 'reauth_required', email: 'me@gmail.com' } }) };
    renderDashboard();
    expect(within(header()).getByText('Gmail access expired. Reconnect to keep tracking.')).toBeVisible();
    fireEvent.click(within(header()).getByRole('button', { name: 'Reconnect Gmail' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Reconnect Gmail' })).getByRole('button', { name: 'Continue to Google' }));
    expect(mocks.startOAuth).toHaveBeenCalledWith('reconnect', expect.anything());
  });

  it('sends an interrupted disconnect to Settings to finish', () => {
    mocks.gmail = { data: gmailStatus({ connection: { state: 'disconnecting' } }) };
    renderDashboard();
    expect(within(header()).getByRole('link', { name: 'Manage Gmail' })).toHaveAttribute('href', '/app/settings');
    expect(within(header()).getByText('Gmail is disconnecting. Finish it in Settings.')).toBeVisible();
  });

  it('keeps the header quiet when Gmail is connected and idle', () => {
    mocks.gmail = { data: gmailStatus() };
    renderDashboard();
    expect(header()).not.toHaveTextContent(/Checking|attention|expired|could not/i);
  });

  it('still lists each pending suggestion in next actions', () => {
    mocks.apps = {
      data: [realApp({ id: 'a1', company: 'Umbrella', suggestion: { id: 's1', proposedStatus: 'Interview', receivedAt: '2026-02-01T00:00:00Z' } })],
      isLoading: false,
    };
    mocks.gmail = { data: gmailStatus({ pendingReviewCount: 1 }) };
    renderDashboard();
    const next = screen.getByRole('heading', { name: 'Next actions' }).closest('section')!;
    const row = within(next).getByRole('link', { name: /Review Gmail update/ });
    expect(row).toHaveAttribute('href', '/app/applications/a1');
    expect(row).toHaveTextContent('An email looks like an interview invite.');
  });
});

describe('Dashboard next actions', () => {
  const nextActions = () => screen.getByRole('heading', { name: 'Next actions' }).closest('section')!;

  it('shows a short all-caught-up line when nothing is known, even for Interview status alone', () => {
    mocks.apps = { data: [realApp({ status: 'Interview' })], isLoading: false };
    mocks.gmail = { data: gmailStatus() };
    renderDashboard();
    expect(nextActions()).toHaveTextContent('You’re all caught up.');
    expect(nextActions()).toHaveTextContent('Interview and assessment times from Gmail');
    // No action cards, and never a dead end: one suggested next step is offered.
    expect(within(nextActions()).queryByRole('list')).not.toBeInTheDocument();
    expect(within(nextActions()).getAllByRole('link')).toHaveLength(1);
  });

  it('suggests the most useful next step when nothing is due', () => {
    mocks.apps = { data: [realApp()], isLoading: false };
    mocks.matches = { data: [] };
    renderDashboard();
    expect(within(nextActions()).getByRole('link', { name: 'Check a job' })).toHaveAttribute('href', '/app/match');
    cleanup();
    mocks.matches = { data: [match()] };
    renderDashboard();
    expect(nextActions()).toHaveTextContent('Tailor your CV for Frontend Engineer at Globex.');
    expect(within(nextActions()).getByRole('link', { name: 'Open match' })).toHaveAttribute('href', '/app/match/m1');
  });

  it('draws the stages as a bar chart whose heights follow the counts, with closed outcomes beside it', () => {
    mocks.apps = { data: [
      realApp({ status: 'Applied' }), realApp({ id: 'a2', status: 'Applied' }), realApp({ id: 'a3', status: 'Interview' }),
      realApp({ id: 'a4', status: 'Rejected' }),
    ], isLoading: false };
    renderDashboard();
    const overview = within(screen.getByRole('heading', { name: /Application overview/ }).closest('section')!);
    const bar = (stage: string) =>
      overview.getByRole('link', { name: new RegExp(`^${stage}: `) }).querySelector<HTMLElement>('[aria-hidden]')!.style.height;
    // The fullest stage sets the scale; half as many is half as tall; an empty stage is only a baseline.
    expect([bar('Saved'), bar('Applied'), bar('Interview'), bar('Offer')]).toEqual(['4px', '82%', '41%', '4px']);
    expect(overview.getByRole('link', { name: 'Applied: 2 applications' })).toHaveTextContent('2Applied');
    expect(overview.getByText('Closed').parentElement).toHaveTextContent('ClosedRejected1Withdrawn0');
  });

  it('lists verified upcoming interview and assessment times, never past or closed ones', () => {
    mocks.apps = {
      data: [
        realApp({
          id: 'a1',
          company: 'Hooli',
          status: 'Interview',
          activity: [event({ scheduledAt: inDays(1) }), event({ scheduledAt: inDays(-2) })],
        }),
        realApp({ id: 'a2', company: 'Stark', activity: [event({ eventType: 'assessment', scheduledAt: inDays(5) })] }),
        realApp({ id: 'a3', company: 'Closed Co', status: 'Rejected', activity: [event({ scheduledAt: inDays(2) })] }),
      ],
      isLoading: false,
    };
    mocks.gmail = { data: gmailStatus() };
    renderDashboard();
    const links = within(nextActions()).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveTextContent('Interview');
    expect(links[0]).toHaveTextContent('Tomorrow');
    expect(links[0]).toHaveTextContent('Hooli');
    expect(links[0]).toHaveAttribute('href', '/app/applications/a1');
    expect(links[1]).toHaveTextContent('Assessment due');
    expect(links[1]).toHaveTextContent('In 5 days');
    expect(nextActions()).not.toHaveTextContent('Closed Co');
  });

  it('includes follow-up dates the user set, after Gmail items', () => {
    mocks.apps = {
      data: [
        realApp({ id: 'f1', company: 'Wayne', followUpDate: dateInDays(-1) }),
        realApp({ id: 'f2', company: 'Later Inc', followUpDate: dateInDays(60) }),
      ],
      isLoading: false,
    };
    renderDashboard();
    const row = within(nextActions()).getByRole('link', { name: /Follow up/ });
    expect(row).toHaveTextContent('Overdue');
    expect(row).toHaveTextContent('Wayne');
    expect(nextActions()).not.toHaveTextContent('Later Inc');
  });

  it('does not show stale Gmail suggestions when Gmail is not connected', () => {
    mocks.apps = {
      data: [realApp({ suggestion: { id: 's1', proposedStatus: 'Offer', receivedAt: '2026-02-01T00:00:00Z' } })],
      isLoading: false,
    };
    mocks.gmail = { data: { available: true, pendingReviewCount: 0, connection: { state: 'not_connected' }, sync: null } };
    renderDashboard();
    expect(within(nextActions()).queryByText(/Review Gmail update/)).not.toBeInTheDocument();
  });
});

describe('Dashboard next actions cards and recent list', () => {
  const nextActions = () => screen.getByRole('heading', { name: 'Next actions' }).closest('section')!;

  it('adds one card for pending Gmail reviews not linked to an application, with the total count', () => {
    mocks.apps = {
      data: [realApp({ id: 'a1', suggestion: { id: 's1', proposedStatus: 'Offer', receivedAt: '2026-02-01T00:00:00Z' } })],
      isLoading: false,
    };
    mocks.gmail = { data: gmailStatus({ pendingReviewCount: 3 }) };
    renderDashboard();
    const links = within(nextActions()).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/app/applications/a1', '/app/applications']);
    expect(links[1]).toHaveTextContent('2 emails need a quick decision.');
    expect(within(nextActions()).getByText('2', { selector: 'span.rounded-full' })).toBeVisible(); // action count
  });

  it('shows at most four action cards and points to the rest', () => {
    mocks.apps = {
      data: Array.from({ length: 6 }, (_, i) => realApp({ id: `f${i}`, company: `Co ${i}`, followUpDate: dateInDays(i) })),
      isLoading: false,
    };
    renderDashboard();
    expect(within(nextActions()).getAllByRole('listitem')).toHaveLength(4);
    expect(within(nextActions()).getByRole('link', { name: /2 more actions on Applications/ })).toHaveAttribute(
      'href',
      '/app/applications',
    );
  });

  it('lists at most four recent applications', () => {
    mocks.apps = {
      data: Array.from({ length: 7 }, (_, i) => realApp({ id: `r${i}`, company: `Recent ${i}` })),
      isLoading: false,
    };
    renderDashboard();
    const recent = screen.getByRole('heading', { name: 'Recent applications' }).closest('section')!;
    expect(within(recent).getAllByRole('link', { name: /Recent \d/ })).toHaveLength(4);
  });
});

describe('Dashboard latest AI match', () => {
  beforeEach(() => {
    mocks.apps = { data: [realApp()], isLoading: false };
  });

  it('shows the real latest score, job and employer, one short insight and a Tailor CV action', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true })); // reduced motion: the score is shown without counting up
    mocks.matches = {
      data: [
        match({ summary: 'Your CV clearly shows React and TypeScript. Testing is not shown yet.' }),
        match({ id: 'm0', jobTitle: 'Older', company: 'Old Co' }),
      ],
    };
    renderDashboard();
    const card = screen.getByRole('heading', { name: 'Latest AI match' }).closest('section')!;
    expect(card).toHaveTextContent('82%');
    expect(within(card).getByRole('link', { name: 'Frontend Engineer' })).toHaveAttribute('href', '/app/match/m1');
    expect(card).toHaveTextContent('Globex');
    expect(card).toHaveTextContent('Your CV clearly shows React and TypeScript.');
    expect(card).not.toHaveTextContent('Testing is not shown yet.'); // one insight only
    expect(card).not.toHaveTextContent('Old Co');
    expect(within(card).getByRole('link', { name: 'Tailor CV for Frontend Engineer at Globex' })).toHaveAttribute(
      'href',
      '/app/match/m1/tailor',
    );
  });

  it('does not show a score the backend marked unavailable', () => {
    mocks.matches = { data: [match({ scoreAvailable: false, score: 0 })] };
    renderDashboard();
    const card = screen.getByRole('heading', { name: 'Latest AI match' }).closest('section')!;
    expect(card).toHaveTextContent('Score unavailable');
    expect(within(card).queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('invites a first match when there is none', () => {
    renderDashboard();
    const card = screen.getByRole('heading', { name: 'Latest AI match' }).closest('section')!;
    expect(within(card).getByRole('link', { name: 'Check a job' })).toHaveAttribute('href', '/app/match');
  });
});

describe('DashboardPage header while loading', () => {
  it('shows no header buttons until it knows whether the user is new (no flash of Check a job match)', () => {
    mocks.apps = { data: undefined, isLoading: true, isError: false };
    renderDashboard();
    expect(within(header()).queryByRole('link', { name: 'Check a job match' })).toBeNull();
    expect(within(header()).queryByRole('button', { name: /Gmail/ })).toBeNull();
  });
});
