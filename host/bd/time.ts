/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { appendLoaderLog, type TimeSource } from "../../clock";
import { VERSION_URL } from "../../constants";

declare const BdApi: any;

/**
 * De onde sai a hora certa: o próprio Discord (mesma origem da página) e o
 * GitHub que o atualizador já usa, pela ponte do carregador. Nada disso exige
 * carregador novo.
 */
export function timeSources(): TimeSource[] {
    const github = (name: string, url: string): TimeSource => ({
        name,
        date: async () => {
            // Sem a ponte, a política de conteúdo do Discord barra parte do GitHub.
            const res = BdApi.Net?.fetch
                ? await BdApi.Net.fetch(url, { redirect: "follow" })
                : await fetch(url, { cache: "no-store" });
            return res.headers.get("date");
        }
    });

    return [
        {
            name: "discord",
            date: async () => {
                const res = await fetch(`/api/v9/gateway?p2ps=${Math.random().toString(36).slice(2)}`, {
                    method: "HEAD",
                    cache: "no-store",
                    credentials: "omit"
                });
                return res.headers.get("date");
            }
        },
        github("github-raw", VERSION_URL),
        github("github", "https://github.com/robots.txt")
    ];
}

/** Console e loader.log. */
export function log(message: string): void {
    console.warn(`[P2PShare] ${message}`);
    try {
        appendLoaderLog(require("fs"), require("path").join(BdApi.Plugins.folder, "loader.log"), message);
    } catch {
        // sem arquivo de log, fica o console
    }
}
