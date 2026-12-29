import type { Transport } from '@sandline/shared/net/net-client.ts';
import { Room, type Conn } from '@sandline/shared/net/room.ts';
import type { MapDef } from '@sandline/shared/map/types.ts';
import type { RoomOptions } from '@sandline/shared/net/protocol.ts';

/** WebSocket to the game server that served this page (or the dev proxy). */
export function openSocket(): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    const t: Transport = { send: (d) => { if (ws.readyState === WebSocket.OPEN) ws.send(d); }, onData: null, onClose: null, close: () => ws.close() };
    const timer = setTimeout(() => { reject(new Error('The game server did not answer.')); ws.close(); }, 8000);
    ws.onopen = () => { clearTimeout(timer); resolve(t); };
    ws.onmessage = (e) => t.onData?.(e.data as string | ArrayBuffer);
    ws.onclose = (e) => { clearTimeout(timer); reject(new Error('Could not reach the game server.')); t.onClose?.(e.reason || 'Connection lost'); };
  });
}

/** A match simulated in this page: the same Room the server runs, minus the network. */
export function openLocal(map: MapDef, options: RoomOptions): { transport: Transport; room: Room; conn: Conn } {
  const room = new Room('LOCAL', map, options);
  room.solo = true;
  const inbox: (string | Uint8Array<ArrayBuffer>)[] = [];
  const transport: Transport = {
    onData: null, onClose: null, close() {},
    send(d) {
      if (typeof d === 'string' && d.startsWith('{"t":"join"')) room.join(conn, JSON.parse(d));
      else room.receive(conn, d);
    },
  };
  const conn: Conn = { send: (d) => { if (transport.onData) { while (inbox.length) transport.onData(inbox.shift()!); transport.onData(d); } else inbox.push(d); } };
  return { transport, room, conn };
}
