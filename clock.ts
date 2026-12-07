/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Hora da internet, para o relógio errado do PC não esconder transmissões.
 *
 * Os avisos nos relays são datados e quem recebe descarta o que está fora de
 * uma janela de 2 minutos: bastava um dos lados com o relógio errado para o
 * "AO VIVO" nunca aparecer. A hora certa vem do cabeçalho `Date` de servidores
 * HTTPS e fica presa ao relógio monotônico: acertar (ou errar) o relógio do PC
 * com o Discord aberto não muda nada.
 *
 * Sem resposta de ninguém, vale o relógio do PC, como antes.
 *
 * Módulo sem Discord: as fontes e o log vêm de fora.
 */

export interface TimeSource {
    name: string;
    /** Cabeçalho `Date` de uma resposta recém-pedida, ou null. */
    date(): Promise<string | null>;
}

export interface ClockOptions {
    /** Relógio do PC. */
    local?: () => number;
    /** Relógio que só anda para a frente, indiferente ao do PC. */
    mono?: () => number;
    log?: (message: string) => void;
    timeoutMs?: number;
    /** Intervalo entre conferências depois de uma que deu certo. */
    resyncMs?: number;
    /** Primeira espera depois de uma falha; dobra até `retryMaxMs`. */
    retryMs?: number;
    retryMaxMs?: number;
}

/** Fora disto a resposta é lixo, não hora. */
const MIN_TIME = Date.UTC(2026, 0, 1);
const MAX_TIME = Date.UTC(2100, 0, 1);
/** Com mais de um ano de erro o HTTPS nem funcionaria: o valor é que está errado. */
const MAX_OFFSET_MS = 366 * 24 * 60 * 60 * 1000;
/** Fontes que diferem mais que isto não concordam. */
const AGREE_MS = 30_000;
/** Mudança que vale avisar quem depende da hora (e registrar de novo). */
const CHANGE_MS = 5_000;
/** A janela do discovery: erro maior que isto vai para o log. */
const REPORT_MS = 120_000;

export class InternetClock {
    private readonly local: () => number;
    private readonly mono: () => number;
    private readonly log: (message: string) => void;
    /** Hora da internet menos o relógio monotônico; null enquanto não souber. */
    private anchor: number | null = null;
    private reported: number | null = null;
    private failing = false;
    private failures = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private running = false;
    private listeners = new Set<() => void>();

    constructor(private sources: readonly TimeSource[], private opts: ClockOptions = {}) {
        this.local = opts.local ?? (() => Date.now());
        this.mono = opts.mono ?? (() => performance.now());
        this.log = opts.log ?? (() => { });
    }

    /** Hora a usar em tudo que vai para fora ou é comparado com o que vem de fora. */
    now(): number {
        return this.anchor === null ? this.local() : Math.round(this.anchor + this.mono());
    }

    /** Quanto somar ao relógio do PC. */
    offsetMs(): number {
        return this.now() - this.local();
    }

    /** Chamado quando `now()` dá um salto por causa de uma conferência. */
    onChange(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Confere agora e continua conferindo de tempos em tempos. */
    start(): void {
        if (this.running) return;
        this.running = true;
        void this.cycle();
    }

    stop(): void {
        this.running = false;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.listeners.clear();
    }

    private async cycle(): Promise<void> {
        const ok = await this.sync();
        if (!this.running) return;

        this.failures = ok ? 0 : this.failures + 1;
        const delay = ok
            ? this.opts.resyncMs ?? 30 * 60_000
            : Math.min(
                this.opts.retryMaxMs ?? 5 * 60_000,
                (this.opts.retryMs ?? 30_000) * 2 ** (this.failures - 1)
            );
        this.timer = setTimeout(() => { void this.cycle(); }, delay);
    }

    /** Uma rodada de consulta. False mantém o que já valia. */
    async sync(): Promise<boolean> {
        const results = await Promise.all(this.sources.map(s => this.sample(s)));
        const anchor = agree(results.filter((a): a is number => a !== null));

        if (anchor === null) {
            if (!this.failing) {
                this.log(this.anchor === null
                    ? "não deu para obter a hora da internet; usando o relógio do PC"
                    : "não deu para conferir a hora da internet; mantendo a última obtida");
            }
            this.failing = true;
            return false;
        }
        this.failing = false;

        const before = this.now();
        this.anchor = anchor;
        this.report();

        if (Math.abs(this.now() - before) > CHANGE_MS) {
            for (const l of this.listeners) {
                try {
                    l();
                } catch (err) {
                    console.error("[P2PShare] ouvinte do relógio falhou", err);
                }
            }
        }
        return true;
    }

    private report(): void {
        const offset = this.offsetMs();
        if (Math.abs(offset) <= REPORT_MS) {
            this.reported = null;
            return;
        }
        if (this.reported !== null && Math.abs(offset - this.reported) <= CHANGE_MS) return;
        this.reported = offset;
        const seconds = Math.round(offset / 1000);
        this.log(
            `relógio do PC ${seconds > 0 ? "atrasado" : "adiantado"} em ${Math.abs(seconds)} s; ` +
            `offset aplicado: ${seconds > 0 ? "+" : ""}${seconds} s`
        );
    }

    /** Âncora segundo uma fonte, ou null se ela falhou ou respondeu bobagem. */
    private async sample(source: TimeSource): Promise<number | null> {
        const started = this.mono();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const header = await Promise.race([
                source.date(),
                new Promise<null>(resolve => {
                    timer = setTimeout(() => resolve(null), this.opts.timeoutMs ?? 5_000);
                })
            ]);
            const ended = this.mono();
            // O cabeçalho só tem segundos: meio segundo em média ficou de fora.
            const server = Date.parse(header ?? "") + 500;
            if (!(server >= MIN_TIME && server < MAX_TIME)) return null;
            if (Math.abs(server - this.local()) > MAX_OFFSET_MS) return null;
            // A resposta foi gerada por volta do meio da ida e volta.
            return server - (started + ended) / 2;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }
}

/**
 * O valor em que as fontes concordam. Uma só respondendo vale; várias, só com
 * pelo menos duas de acordo (ex.: uma servindo `Date` velho de um cache).
 */
function agree(values: number[]): number | null {
    if (values.length <= 1) return values[0] ?? null;

    const sorted = [...values].sort((a, b) => a - b);
    let best: number[] = [];
    for (let i = 0; i < sorted.length; i++) {
        const group = sorted.slice(i).filter(v => v - sorted[i] <= AGREE_MS);
        if (group.length > best.length) best = group;
    }
    return best.length >= 2 ? best[Math.floor((best.length - 1) / 2)] : null;
}

interface LogFs {
    existsSync(path: string): boolean;
    readFileSync(path: string, encoding: "utf8"): string;
    writeFileSync(path: string, data: string, encoding: "utf8"): void;
}

/**
 * Acrescenta uma linha ao loader.log do carregador.
 *
 * O plugin se atualiza sozinho, o carregador não: a ponte que já está
 * instalada só sabe ler e gravar o arquivo inteiro. Sem loader.log (outro
 * host), não cria nada.
 */
export function appendLoaderLog(fs: LogFs, file: string, message: string): void {
    try {
        if (!fs.existsSync(file)) return;
        const line = `${new Date().toISOString()} [plugin] ${message}\n`;
        fs.writeFileSync(file, fs.readFileSync(file, "utf8") + line, "utf8");
    } catch {
        // log nunca derruba nada
    }
}
