import { describe, expect, it } from '@jest/globals';
import { buildPushText, classifyFcmResponse } from './push.logic';

describe('buildPushText', () => {
  it('announces a new job with the customer name', () => {
    expect(buildPushText('job_assigned', 'Ali Khan', undefined, false)).toEqual({ title: 'New job', body: 'Ali Khan' });
  });

  it('says the job is queued when the technician is already on another job', () => {
    const text = buildPushText('job_assigned', 'Ali Khan', undefined, true);
    expect(text?.title).toBe('New job added to your list');
    expect(text?.body).toContain('after your current job');
  });

  it('tells the technician about cancellations, reschedules and reassignments', () => {
    expect(buildPushText('job_cancelled', 'Ali Khan', undefined, false)?.title).toBe('Job cancelled');
    expect(buildPushText('job_changed', 'Ali Khan', 'rescheduled', false)?.title).toBe('Job time changed');
    expect(buildPushText('job_changed', 'Ali Khan', 'reassigned', false)?.title).toBe('Job given to someone else');
  });

  it('ignores events it does not know', () => {
    expect(buildPushText('payment_received', 'Ali Khan', undefined, false)).toBeNull();
  });
});

describe('classifyFcmResponse', () => {
  it('maps Firebase answers to what the sender should do', () => {
    expect(classifyFcmResponse(200, undefined)).toBe('sent');
    expect(classifyFcmResponse(404, 'UNREGISTERED')).toBe('unregistered');
    expect(classifyFcmResponse(400, 'INVALID_ARGUMENT')).toBe('rejected');
    expect(classifyFcmResponse(403, 'SENDER_ID_MISMATCH')).toBe('retry');
    expect(classifyFcmResponse(429, 'QUOTA_EXCEEDED')).toBe('retry');
    expect(classifyFcmResponse(503, 'UNAVAILABLE')).toBe('retry');
  });
});
