import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import type { Response } from 'express';
import type { OutboxEvent } from '../types.js';

export type DomainEventType =
  | 'card.moved'
  | 'wip.exceeded'
  | 'portfolio.health_changed'
  | 'task.created'
  | 'task.updated'
  | 'task.reviewed'
  | 'project.created'
  | 'project.gate_approved'
  | 'risk.created'
  | 'rbac.changed'
  | 'audit.logged';

interface SseClient {
  res: Response;
  orgId: string;
  userId: string;
  canReadOrgEvents: boolean;
  allowedProjectIds: Set<string>;
}

class DomainEventBus extends EventEmitter {
  private clients = new Map<string, SseClient>();
  public outbox: OutboxEvent[] = [];

  registerClient(
    clientId: string,
    orgId: string,
    userId: string,
    res: Response,
    scope: { canReadOrgEvents: boolean; allowedProjectIds: Set<string> },
  ): void {
    this.clients.set(clientId, {
      res,
      orgId,
      userId,
      canReadOrgEvents: scope.canReadOrgEvents,
      allowedProjectIds: scope.allowedProjectIds,
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId, ts: new Date().toISOString() })}\n\n`);
  }

  unregisterClient(clientId: string): void {
    this.clients.delete(clientId);
  }

  publish(
    organizationId: string,
    eventType: DomainEventType,
    aggregateType: string,
    aggregateId: string,
    payload: Record<string, unknown>,
    opts?: { projectId?: string; adminOnly?: boolean; targetUserId?: string },
  ): OutboxEvent {
    const evt: OutboxEvent = {
      id: crypto.randomUUID(),
      organizationId,
      eventType,
      aggregateType,
      aggregateId,
      payload,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    this.outbox.unshift(evt);
    if (this.outbox.length > 500) this.outbox.pop();

    const frame = `event: ${eventType}\ndata: ${JSON.stringify(evt)}\n\n`;
    const eventProjectId = opts?.projectId;
    const isAdminOnly = Boolean(opts?.adminOnly || eventType === 'rbac.changed' || eventType === 'audit.logged');

    for (const [, client] of this.clients) {
      if (client.orgId !== organizationId) continue;
      if (isAdminOnly && !client.canReadOrgEvents && (!opts?.targetUserId || client.userId !== opts.targetUserId)) {
        continue;
      }
      if (eventProjectId && !client.canReadOrgEvents && !client.allowedProjectIds.has(eventProjectId)) {
        continue;
      }
      try {
        client.res.write(frame);
      } catch {
        // Ignore broken pipe; cleanup happens on 'close'
      }
    }

    evt.status = 'published';
    this.emit(eventType, evt);
    return evt;
  }

  getActiveClientCount(): number {
    return this.clients.size;
  }
}

export const eventBus = new DomainEventBus();
