/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DEFAULT_BUDGET_MBPS } from "../../constants";
import type { Host, ToastKind } from "../types";
import * as api from "./api";
import { captureIsolatedAudio } from "./audioHelper";
import { loadSetting } from "./settings";
import { log, timeSources } from "./time";
import * as ui from "./ui";

declare const BdApi: any;


const TOAST_TYPE: Record<ToastKind, string> = {
    info: "info",
    success: "success",
    error: "error"
};

export const host: Host = {
    getCurrentUserId: api.getCurrentUserId,
    getCurrentUsername: api.getCurrentUsername,
    getUsername: api.getUsername,
    getVoiceChannelId: api.getVoiceChannelId,

    sendMessage: api.sendMessage,
    deleteMessage: api.deleteMessage,
    uploadTextAttachment: api.uploadTextAttachment,
    fetchAttachmentText: api.fetchAttachmentText,
    fetchRecentMessages: api.fetchRecentMessages,
    openDm: api.openDm,

    onMessageCreate: api.onMessageCreate,
    onMessageDelete: api.onMessageDelete,
    onVoiceChannelChange: api.onVoiceChannelChange,

    openRelaySocket: api.openRelaySocket,
    timeSources,
    log,
    getSelectedGuildId: api.getSelectedGuildId,
    getChannelGuildId: api.getChannelGuildId,
    getGuildVoiceChannelIds: api.getGuildVoiceChannelIds,
    isUserInVoiceChannel: api.isUserInVoiceChannel,
    onNavigationChange: api.onNavigationChange,

    toast: (message, kind) => BdApi.UI.showToast(message, { type: TOAST_TYPE[kind] }),
    getBudgetMbps: () => loadSetting("uploadBudgetMbps", DEFAULT_BUDGET_MBPS),
    shouldCaptureAudio: () => loadSetting("captureAudio", true),
    getAudioDeviceId: () => loadSetting<string | null>("audioDeviceId", null),
    captureIsolatedAudio: sourceId => captureIsolatedAudio(sourceId),
    pickSource: ui.openSourcePicker,

    mountOverlay: ui.mountOverlay,
    unmountOverlay: ui.unmountOverlay,
    unmountAllOverlays: ui.unmountAllOverlays,
    setOverlayViewers: ui.setOverlayViewers,

    setLiveUsers: ui.setLiveUsers
};

export { ui };
export type { BeaconNotice, Host, HostMessage, ToastKind } from "../types";
export { loadSetting, saveSetting } from "./settings";
