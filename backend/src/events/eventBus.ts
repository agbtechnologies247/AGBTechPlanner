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

class DomainEventBus extends EventEmitter {
  private clients = new Map<string, { res: Response; orgId: string; userId: string }>();
  public outbox: OutboxEvent[] = [];

  registerClient(clientId: string, orgId: string, userId: string, res: Response): void {
    this.clients.set(clientId, { res, orgId, userId });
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

    // Transactional outbox record (in Postgres mode, inserted inside same TX as state change)
    this.outbox.unshift(evt);
    if (this.outbox.length > 500) this.outbox.pop();

    // Broadcast to connected tenant SSE clients
    const frame = `event: ${eventType}\ndata: ${JSON.stringify(evt)}\n\n`;
    for (const [, client] of this.clients) {
      if (client.orgId === organizationId) {
        try {
          client.res.write(frame);
        } catch {
          // Ignore broken pipe; cleanup happens on 'close'
        }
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
