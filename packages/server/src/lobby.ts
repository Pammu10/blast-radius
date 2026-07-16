import { Room } from './room';

const WORDS = [
  'TIGER', 'EAGLE', 'MANGO', 'DELTA', 'RIVER', 'STORM', 'NOVA', 'PIXEL',
  'LUNAR', 'CORAL', 'EMBER', 'FROST', 'ORBIT', 'QUARK', 'SPARK', 'ZEBRA',
];

const REAP_AFTER_MS = 5 * 60_000;

function pick(): string {
  return WORDS[Math.floor(Math.random() * WORDS.length)];
}

export class Lobby {
  private rooms = new Map<string, Room>();

  get size(): number {
    return this.rooms.size;
  }

  createRoom(vsBot = false): Room {
    let code = `${pick()}-${pick()}`;
    for (let attempt = 0; this.rooms.has(code); attempt++) {
      code = attempt < 20
        ? `${pick()}-${pick()}`
        : `${pick()}-${pick()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    }
    const room = new Room(code, { vsBot });
    this.rooms.set(code, room);
    room.start();
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  reap(now: number = Date.now()): void {
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && now - room.emptySince > REAP_AFTER_MS) {
        room.stop();
        this.rooms.delete(code);
      }
    }
  }
}
