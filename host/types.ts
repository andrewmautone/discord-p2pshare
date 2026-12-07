/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { CaptureChoice, CaptureSource } from "../capture";
import type { TimeSource } from "../clock";
import type { RelaySocket } from "../nostr/pool";

/**
 * Tudo que o plugin precisa do client mod hospedeiro.
 *
 * Existe para que a lógica (protocolo, WebRTC, orquestração) não saiba em qual
 * mod está rodando. Vencord e BetterDiscord fornecem uma implementação cada, e
 * o build escolhe qual entra no bundle.
 */

export interface HostMessage {
    id: string;
    channel_id: string;
    content: string;
    author: { id: string; username: string; };
    attachments?: { filename: string; url: string; }[];
}

export type ToastKind = "info" | "success" | "error";

/** O que o host precisa saber para anunciar uma transmissão disponível. */
export interface BeaconNotice {
    sessionId: string;
    broadcasterName: string;
}

export interface OverlayOptions {
    /**
     * Silencia o áudio local. Obrigatório na prévia da própria tela: sem isso
     * o áudio do sistema volta pelos alto-falantes e microfona.
     */
    muted?: boolean;
    /** Texto do botão de fechar. O padrão não diz o que realmente acontece. */
    closeLabel?: string;
    /**
     * Dono da transmissão. Com ele o vídeo pode ser pintado dentro do quadro
     * dessa pessoa na grade da chamada, em vez de numa janela solta.
     */
    userId?: string;

    /**
     * Permite fechar. Falso na prévia da própria tela: ali não existe
     * "parar de assistir", e o botão só ocuparia espaço no quadro.
     */
    closable?: boolean;
}

export interface Host {
    // --- identidade e contexto ---
    getCurrentUserId(): string;
    getCurrentUsername(): string;
    /** Nome de exibição de um usuário. Cai no próprio id se não conhecer. */
    getUsername(userId: string): string;
    /** Canal de voz em que o usuário está, ou null. */
    getVoiceChannelId(): string | null;

    // --- mensagens ---
    sendMessage(channelId: string, content: string): Promise<string>;
    deleteMessage(channelId: string, messageId: string): Promise<void>;
    uploadTextAttachment(
        channelId: string,
        filename: string,
        text: string,
        content: string
    ): Promise<void>;
    fetchAttachmentText(url: string): Promise<string>;
    /**
     * Mensagens recentes do canal, da mais nova para a mais antiga.
     *
     * Existe porque o beacon é anunciado uma única vez, por evento: quem entra
     * no canal depois da transmissão começar nunca veria nada. Devolve lista
     * vazia quando não dá para ler — descobrir menos é melhor que quebrar.
     */
    fetchRecentMessages(channelId: string, limit?: number): Promise<HostMessage[]>;
    /** Canal de DM com o usuário, ou null quando o Discord não deixa abrir. */
    openDm(userId: string): Promise<string | null>;

    onMessageCreate(handler: (message: HostMessage) => void): () => void;
    onMessageDelete(handler: (channelId: string, messageId: string) => void): () => void;
    /**
     * Avisa quando o usuário entra, sai ou troca de canal de voz.
     * `null` significa que ele saiu da voz.
     */
    onVoiceChannelChange(handler: (channelId: string | null) => void): () => void;

    // --- descoberta pelos relays Nostr ---
    /** Conexão com um relay (a página do Discord não pode abrir sozinha). */
    openRelaySocket(url: string): RelaySocket;
    /** Servidores consultados para saber a hora certa (ver clock.ts). */
    timeSources(): TimeSource[];
    /** Diagnóstico que precisa sobreviver ao console. */
    log(message: string): void;
    /** Servidor aberto na tela, ou null. */
    getSelectedGuildId(): string | null;
    /** Servidor dono de um canal, ou null. */
    getChannelGuildId(channelId: string): string | null;
    /** Canais de voz do servidor que o usuário enxerga. */
    getGuildVoiceChannelIds(guildId: string): string[];
    /** A pessoa está agora neste canal de voz? */
    isUserInVoiceChannel(userId: string, channelId: string): boolean;
    /** Troca de servidor/canal na tela ou mudança de quem está na voz. */
    onNavigationChange(handler: () => void): () => void;


    // --- interface ---
    toast(message: string, kind: ToastKind): void;
    /** Orçamento de upload configurado pelo usuário, em Mbps. */
    getBudgetMbps(): number;
    /**
     * Transmitir o áudio do sistema junto do vídeo.
     *
     * Desligado quando quem transmite não quer devolver o áudio do próprio
     * Discord para a chamada.
     */
    shouldCaptureAudio(): boolean;
    /**
     * Dispositivo de entrada a capturar, ou null para o áudio do sistema.
     * Serve para transmitir só o áudio de um app roteado a um cabo virtual.
     */
    getAudioDeviceId(): string | null;

    /**
     * Áudio combinando com a fonte escolhida.
     *
     * Janela: só o áudio do programa dono dela. Monitor: tudo menos o
     * Discord. Devolve null quando não há como isolar — aí quem chama segue
     * com o loopback comum, que é pior mas funciona.
     */
    captureIsolatedAudio(
        sourceId: string
    ): Promise<{ track: MediaStreamTrack; stop: () => void; } | null>;
    /**
     * Abre o seletor de tela/janela, onde o usuário também decide sobre o
     * áudio. Resolve com null se cancelar.
     */
    pickSource(sources: CaptureSource[]): Promise<CaptureChoice | null>;

    mountOverlay(
        sessionId: string,
        stream: MediaStream,
        title: string,
        onClose: () => void,
        opts?: OverlayOptions
    ): void;
    unmountOverlay(sessionId: string): void;
    unmountAllOverlays(): void;

    /**
     * Lista quem está assistindo, dentro da janela de prévia do emissor.
     * Lista vazia significa ninguém conectado ainda.
     */
    setOverlayViewers(sessionId: string, names: string[]): void;


    /**
     * Marca quem está transmitindo na lista de participantes do canal de voz.
     * Cada entrada traz o id e os nomes possíveis, porque o painel mostra ora
     * o nome de exibição, ora o username.
     */
    setLiveUsers(users: {
        id: string;
        names: string[];
        /** Ausente quando é o próprio usuário transmitindo. */
        onWatch?: () => void;
    }[]): void;
}
