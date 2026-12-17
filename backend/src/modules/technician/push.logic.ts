export const PUSH_EVENT_TYPES = ['job_assigned', 'job_cancelled', 'job_changed'] as const;

export interface PushText {
  title: string;
  body: string;
}

export function buildPushText(
  eventType: string,
  customerName: string | null,
  reason: string | undefined,
  busy: boolean,
): PushText | null {
  const who = customerName ?? '';
  switch (eventType) {
    case 'job_assigned':
      return busy
        ? { title: 'New job added to your list', body: who ? `${who} - after your current job` : 'After your current job' }
        : { title: 'New job', body: who };
    case 'job_cancelled':
      return { title: 'Job cancelled', body: who };
    case 'job_changed':
      return reason === 'reassigned'
        ? { title: 'Job given to someone else', body: who }
        : { title: 'Job time changed', body: who };
    default:
      return null;
  }
}

export type SendOutcome = 'sent' | 'unregistered' | 'rejected' | 'retry';

// FCM v1: 404/UNREGISTERED means the token is dead; other 4xx the message itself is bad (retrying cannot help);
// auth problems (401/403), rate limits and 5xx are worth retrying.
export function classifyFcmResponse(status: number, errorCode: string | undefined): SendOutcome {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || errorCode === 'UNREGISTERED') return 'unregistered';
  if (status === 401 || status === 403 || status === 429 || status >= 500) return 'retry';
  return 'rejected';
}
