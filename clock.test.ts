/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { appendLoaderLog, InternetClock, type TimeSource } from "./clock";
import { Discovery, type PoolLike } from "./discovery";
import { type NostrEvent, P2PSHARE_KIND } from "./nostr/event";
import { RelayPool, type RelaySocket } from "./nostr/pool";

const MIN10 = 10 * 60_000;
/** Hora "verdadeira" dos testes. */
const realNow = () => Date.UTC(2026, 11, 7, 12) + performance.now();

/** Fonte que responde a hora verdadeira deslocada de `errorMs`. */
const source = (errorMs = 0, name = "s"): TimeSource => ({
    name,
    date: async () => new Date(realNow() + errorMs).toUTCString()
});
const dead: TimeSource = { name: "fora", date: async () => { throw new Error("sem rede"); } };
const hung: TimeSource = { name: "mudo", date: () => new Promise(() => { }) };

/** Relógio de um PC errado em `skewMs`. */
function pc(skewMs: number, sources: TimeSource[] = [source(), source(), source()]) {
    const lines: string[] = [];
    const state = { skew: skewMs };
    const clock = new InternetClock(sources, {
        local: () => realNow() + state.skew,
        log: m => lines.push(m),
        timeoutMs: 50
    });
    return { clock, lines, state };
}

const close = (a: number, b: number, tolerance = 2_000) =>
    assert.ok(Math.abs(a - b) <= tolerance, `${a} longe de ${b}`);

describe("InternetClock", () => {
    for (const skew of [MIN10, -MIN10]) {
        it(`relógio ${skew > 0 ? "adiantado" : "atrasado"} em 10 min: corrige e registra o offset`, async () => {
            const { clock, lines } = pc(skew);
            assert.equal(await clock.sync(), true);
            close(clock.now(), realNow());
            close(clock.offsetMs(), -skew);
            assert.equal(lines.length, 1);
            assert.match(lines[0], skew > 0 ? /adiantado.*offset aplicado: -(599|600|601) s/ : /atrasado.*offset aplicado: \+(599|600|601) s/);

            await clock.sync();
            assert.equal(lines.length, 1, "não repete a mesma linha a cada conferência");
        });
    }

    it("diferença pequena não vai para o log", async () => {
        const { clock, lines } = pc(3_000);
        await clock.sync();
        close(clock.now(), realNow());
        assert.deepEqual(lines, []);
    });

    it("sem fonte nenhuma fica o relógio do PC e registra uma vez", async () => {
        const { clock, lines } = pc(MIN10, [dead, hung, { name: "vazio", date: async () => null }]);
        assert.equal(await clock.sync(), false);
        assert.equal(await clock.sync(), false);
        close(clock.now(), realNow() + MIN10);
        assert.equal(lines.length, 1);
        assert.match(lines[0], /não deu para obter a hora/);
    });

    it("uma fonte só respondendo basta; a muda é cortada pelo tempo limite", async () => {
        const { clock } = pc(MIN10, [dead, hung, source()]);
        assert.equal(await clock.sync(), true);
        close(clock.now(), realNow());
    });

    it("descarta valor absurdo", async () => {
        const fixed = (value: string): TimeSource => ({ name: value, date: async () => value });
        const { clock } = pc(0, [
            fixed("Thu, 01 Jan 1970 00:00:00 GMT"),
            fixed("Fri, 01 Jan 2150 00:00:00 GMT"),
            fixed("Sun, 07 Dec 2031 12:00:00 GMT"),
            fixed("não é data")
        ]);
        assert.equal(await clock.sync(), false);
        close(clock.now(), realNow());
    });

    it("fonte com Date velho perde para as duas que concordam", async () => {
        const { clock } = pc(-MIN10, [source(-12 * 60 * 60_000), source(), source()]);
        await clock.sync();
        close(clock.now(), realNow());
    });

    it("duas fontes em desacordo não decidem", async () => {
        const { clock } = pc(0, [source(0), source(MIN10)]);
        assert.equal(await clock.sync(), false);
        close(clock.now(), realNow());
    });

    it("mexer no relógio do PC depois não muda a hora; queda da rede mantém a última", async () => {
        let up = true;
        const flaky: TimeSource = { name: "f", date: async () => up ? new Date(realNow()).toUTCString() : null };
        const { clock, state } = pc(MIN10, [flaky]);
        await clock.sync();
        state.skew = 0;
        close(clock.now(), realNow());
        up = false;
        assert.equal(await clock.sync(), false);
        close(clock.now(), realNow());
    });

    it("avisa quando a hora dá um salto, e só então", async () => {
        const { clock } = pc(MIN10);
        let changes = 0;
        clock.onChange(() => changes++);
        await clock.sync();
        await clock.sync();
        assert.equal(changes, 1);
    });
});

describe("relógios errados na descoberta", () => {
    const CH = "1141498155561664692";
    const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));
    const open: { close(): void; }[] = [];
    afterEach(() => { for (const o of open.splice(0)) o.close(); });

    /** Relay de mentira que, como os de verdade, respeita o `since` ao repassar. */
    function relay() {
        const clients = new Set<{ socket: RelaySocket; since: number; }>();
        return () => {
            const me = { since: Infinity, socket: null as unknown as RelaySocket };
            me.socket = {
                onopen: null, onmessage: null, onclose: null,
                close: () => { clients.delete(me); },
                send: data => {
                    const msg = JSON.parse(data);
                    if (msg[0] === "REQ") me.since = msg[2].since;
                    if (msg[0] !== "EVENT") return;
                    const event = msg[1] as NostrEvent;
                    for (const c of clients) {
                        if (c === me || event.created_at < c.since) continue;
                        c.socket.onmessage?.(JSON.stringify(["EVENT", "p2ps", event]));
                    }
                }
            };
            clients.add(me);
            setTimeout(() => me.socket.onopen?.(), 0);
            return me.socket;
        };
    }

    /** Um lado completo, montado como em signaling.ts. */
    async function side(factory: () => RelaySocket, id: string, skew: number, sources?: TimeSource[]) {
        const { clock } = pc(skew, sources);
        const now = () => clock.now();
        const pool = new RelayPool(["wss://x"], factory, { kind: P2PSHARE_KIND, now });
        const d = new Discovery(pool as PoolLike, { me: () => ({ id, name: `user${id}` }), now, renewMs: 100 });
        clock.onChange(() => pool.resubscribe());
        open.push(d, pool, { close: () => clock.stop() });
        await d.watch([CH]);
        await tick(); // inscrito com a hora errada, como no app antes de a resposta chegar
        clock.start();
        return d;
    }

    for (const [a, b] of [[MIN10, 0], [-MIN10, 0], [0, MIN10], [0, -MIN10], [MIN10, -MIN10]]) {
        it(`quem transmite ${a / 60_000} min e quem assiste ${b / 60_000} min: aviso, offer e answer passam`, async () => {
            const factory = relay();
            const host = await side(factory, "1", a);
            const viewer = await side(factory, "2", b);
            const signals: string[] = [];
            host.onSignal(s => signals.push(s.kind));
            viewer.onSignal(s => signals.push(s.kind));

            host.startLive(CH, "sess1");
            await tick(250);
            assert.equal(viewer.live().length, 1);

            await viewer.sendSignal(CH, "sess1", "offer", "1", "O");
            await tick();
            await host.sendSignal(CH, "sess1", "answer", "2", "A");
            await tick();
            assert.deepEqual(signals, ["offer", "answer"]);
        });
    }

    it("controle: sem hora da internet, 10 minutos de diferença escondem o aviso", async () => {
        const factory = relay();
        const host = await side(factory, "1", MIN10, [dead]);
        const viewer = await side(factory, "2", 0);
        host.startLive(CH, "sess1");
        await tick(250);
        assert.equal(viewer.live().length, 0);
    });
});

describe("appendLoaderLog", () => {
    const fakeFs = (files: Record<string, string>) => ({
        existsSync: (p: string) => p in files,
        readFileSync: (p: string) => files[p],
        writeFileSync: (p: string, d: string) => { files[p] = d; }
    });

    it("acrescenta sem apagar o que havia", () => {
        const files = { "loader.log": "antes\n" };
        appendLoaderLog(fakeFs(files), "loader.log", "offset aplicado: -600 s");
        assert.match(files["loader.log"], /^antes\n\S+ \[plugin\] offset aplicado: -600 s\n$/);
    });

    it("sem loader.log não cria nada, e erro de disco não sobe", () => {
        const files: Record<string, string> = {};
        appendLoaderLog(fakeFs(files), "loader.log", "x");
        assert.deepEqual(files, {});
        appendLoaderLog({ ...fakeFs(files), existsSync: () => { throw new Error("disco"); } }, "loader.log", "x");
    });
});
