import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, jest } from '@jest/globals';
import { AuthService } from './auth.service';
import { TenantGuard } from '../security/tenant.guard';
import { RequestContext } from '../security/request-context';
import { AppConfigService } from '../../shared/app-config.service';
import { DatabaseService } from '../../shared/database.service';

type QueryResult<T> = { rows: T[]; rowCount: number };

function result<T>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length };
}

const appConfig = { jwtUserSecret: 'test-secret' } as AppConfigService;
const jwtService = new JwtService({});

describe('AuthService.technicianLogin', () => {
  function build(options: { userRow?: Record<string, unknown> | null }) {
    const clientQuery = jest.fn(async (text: string) => {
      if (text.includes('INSERT INTO technician_sessions')) {
        return result([{ id: 'session-1' }]);
      }
      return result([]);
    });
    const db = {
      query: jest.fn(async () => result(options.userRow ? [options.userRow] : [])),
      withTransaction: jest.fn(async (work: (client: { query: typeof clientQuery }) => Promise<unknown>) =>
        work({ query: clientQuery }),
      ),
    };
    const service = new AuthService(db as unknown as DatabaseService, jwtService, appConfig);
    return { service, db, clientQuery };
  }

  function technicianRow(service: AuthService) {
    return {
      id: 'tech-1',
      organization_id: 'org-1',
      role: 'technician',
      full_name: 'Ali Raza',
      email: 'ali@example.com',
      password_hash: service.hashPassword('correct-password'),
    };
  }

  it('rejects an unknown technician or an office account', async () => {
    const { service } = build({ userRow: null });
    await expect(
      service.technicianLogin({ email: 'owner@example.com', password: 'x', deviceId: 'device-0001' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a wrong password', async () => {
    const { service: probe } = build({});
    const { service } = build({ userRow: technicianRow(probe) });
    await expect(
      service.technicianLogin({ email: 'ali@example.com', password: 'wrong', deviceId: 'device-0001' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revokes the old phone, opens a session and issues a one-year token carrying its id', async () => {
    const { service: probe } = build({});
    const { service, clientQuery } = build({ userRow: technicianRow(probe) });

    const out = await service.technicianLogin({
      email: ' Ali@Example.com ',
      password: 'correct-password',
      deviceId: 'device-0001',
      deviceLabel: 'Samsung A14',
      appVersion: '1.0.0',
    });

    const queries = clientQuery.mock.calls.map((call) => String(call[0]));
    expect(queries[0]).toContain('revoked_reason = \'signed_in_elsewhere\'');
    expect(queries[1]).toContain('INSERT INTO technician_sessions');

    const payload = await jwtService.verifyAsync<{ sid: string; role: string; exp: number; iat: number }>(
      out.accessToken,
      { secret: 'test-secret' },
    );
    expect(payload.sid).toBe('session-1');
    expect(payload.role).toBe('technician');
    const days = (payload.exp - payload.iat) / 86400;
    expect(days).toBe(365);
    expect(out.user.role).toBe('technician');
  });
});

describe('AuthService.technicianLogout', () => {
  it('revokes only the caller\'s own session', async () => {
    const db = { query: jest.fn(async () => result([])) };
    const service = new AuthService(db as unknown as DatabaseService, jwtService, appConfig);
    const ctx: RequestContext = {
      organizationId: 'org-1',
      userId: 'tech-1',
      role: 'technician',
      sessionId: 'session-1',
    };

    await expect(service.technicianLogout(ctx)).resolves.toEqual({ ok: true });
    expect(db.query).toHaveBeenCalledTimes(1);
    const [text, params] = db.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(text).toContain("revoked_reason = 'signed_out'");
    expect(params).toEqual(['session-1', 'tech-1']);
  });
});

describe('TenantGuard technician sessions', () => {
  async function runGuard(options: { sid?: string; sessionActive: boolean }) {
    const db = {
      query: jest.fn(async (text: string) => {
        if (text.includes('FROM organizations')) return result([{ id: 'org-1' }]);
        if (text.includes('FROM technician_sessions')) {
          return options.sessionActive ? result([{ id: options.sid }]) : result([]);
        }
        return result([]);
      }),
    };
    const guard = new TenantGuard(jwtService, db as unknown as DatabaseService, appConfig);
    const token = await jwtService.signAsync(
      { sub: 'tech-1', organization_id: 'org-1', role: 'technician', ...(options.sid ? { sid: options.sid } : {}) },
      { secret: 'test-secret', expiresIn: '1h' },
    );
    const req: { headers: Record<string, string>; context?: RequestContext } = {
      headers: { authorization: `Bearer ${token}` },
    };
    const execContext = {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;

    const outcome = guard.canActivate(execContext);
    return { outcome, req, db };
  }

  it('lets a technician with an active session through and exposes the session id', async () => {
    const { outcome, req } = await runGuard({ sid: 'session-1', sessionActive: true });
    await expect(outcome).resolves.toBe(true);
    expect(req.context?.sessionId).toBe('session-1');
  });

  it('ends the session when it was revoked, or the technician was deactivated', async () => {
    const { outcome } = await runGuard({ sid: 'session-1', sessionActive: false });
    await expect(outcome).rejects.toThrow('Session ended');
  });

  it('leaves ordinary web tokens without a session id untouched', async () => {
    const { outcome, db } = await runGuard({ sessionActive: false });
    await expect(outcome).resolves.toBe(true);
    const sessionQueries = db.query.mock.calls.filter((call) => String(call[0]).includes('technician_sessions'));
    expect(sessionQueries).toHaveLength(0);
  });
});
