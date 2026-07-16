import type { ClientMsg, ServerMsg } from '@blast/shared';

export interface LagSettings {
  delayMs: number;  // one-way artificial latency
  jitterMs: number; // random extra delay, uniform [0, jitterMs)
  loss: number;     // probability 0..1 a message is dropped
}

/** Artificial-latency shim. Preserves ordering (TCP semantics), can delay and drop. */
export class LagShim {
  settings: LagSettings = { delayMs: 0, jitterMs: 0, loss: 0 };
  private lastDelivery = 0;

  wrap<T>(deliver: (item: T) => void): (item: T) => void {
    return (item: T) => {
      const { delayMs, jitterMs, loss } = this.settings;
      if (delayMs === 0 && jitterMs === 0 && loss === 0) {
        deliver(item);
        return;
      }
      if (Math.random() < loss) return;
      const now = Date.now();
      const target = Math.max(now + delayMs + Math.random() * jitterMs, this.lastDelivery);
      this.lastDelivery = target;
      setTimeout(() => deliver(item), Math.max(0, target - now));
    };
  }
}

export class NetClient {
  sendLag = new LagShim();
  recvLag = new LagShim();
  onMessage: (msg: ServerMsg) => void = () => {};
  onOpen: () => void = () => {};
  onClose: () => void = () => {};

  private ws: WebSocket | null = null;
  private rawSend: (data: string) => void = () => {};

  connect(url: string): void {
    this.close();
    const ws = new WebSocket(url);
    this.ws = ws;
    this.rawSend = this.sendLag.wrap((data: string) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    });
    const deliver = this.recvLag.wrap((data: string) => {
      this.onMessage(JSON.parse(data) as ServerMsg);
    });
    ws.onopen = () => this.onOpen();
    ws.onclose = () => {
      if (this.ws === ws) this.onClose();
    };
    ws.onmessage = (ev) => deliver(String(ev.data));
  }

  send(msg: ClientMsg): void {
    this.rawSend(JSON.stringify(msg));
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
