import { buildChatRequestPreview, formatChatRequestPreview } from '../chat-request.js';
import { normalizeBaseUrl, normalizeImageScheduler, normalizeSwarmSampler } from '../utils.js';
import { buildComfyMossPrompt } from './comfy-moss.js';
import type {
    GeneratedCharacterDraft,
    GeneratorAsset,
    GeneratorJob,
    ModernCharacter,
    ModernMessage,
    ModernSettings,
    PublicCharacter
} from './types.js';

async function responsePayload(response: Response): Promise<any> {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(
            payload?.error?.message || payload?.error || `Request failed (${response.status})`
        );
    }
    return payload;
}

async function jsonRequest(url: string, init: RequestInit = {}): Promise<any> {
    const response = await fetch(url, {
        cache: 'no-store',
        ...init,
        headers: { 'Content-Type': 'application/json', ...(init.headers || {}) }
    });
    return responsePayload(response);
}

export function createChatPreview(
    settings: ModernSettings,
    character: ModernCharacter,
    messages: ModernMessage[],
    draft: string
) {
    const preview = buildChatRequestPreview({
        draftMessage: draft,
        systemPrompt: character.systemPrompt || settings.systemPrompt,
        protectedImagePromptLanguage: settings.protectedImagePromptLanguage,
        historyMessages: messages,
        memorySnapshots: character.memorySnapshots || [],
        contextMessageCount: character.contextMessageCount || settings.contextMessageCount,
        openrouterKey: settings.openrouterKey,
        openrouterModel: settings.openrouterModel,
        openrouterReasoningEnabled: settings.openrouterReasoningEnabled,
        openrouterReasoningEffort: settings.openrouterReasoningEffort as any,
        openrouterSessionId: character.openrouterSessionId || '',
        currentUrl: window.location.href
    });
    if (settings.textProvider === 'grok-cli') {
        const grok = {
            ...preview,
            provider: 'grok-cli',
            url: '/api/experimental/grok/chat',
            headers: { 'Content-Type': 'application/json' },
            body: { model: settings.grokModel || '', messages: preview.body.messages }
        };
        return { ...grok, displayText: formatChatRequestPreview(grok) };
    }
    return preview;
}

function chatContent(value: unknown): string {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value)) return '';
    return value
        .map((part) => {
            if (typeof part === 'string') return part;
            if (part && typeof part === 'object' && 'text' in part) {
                return String((part as { text?: unknown }).text || '');
            }
            return '';
        })
        .join('');
}

function streamError(payload: any): Error | null {
    const error = payload?.error;
    if (!error) return null;
    return new Error(error?.message || String(error));
}

async function readChatEventStream(
    response: Response,
    onContent?: (content: string) => void
): Promise<string> {
    if (!response.body) throw new Error('The model returned an unreadable response stream.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';

    const processEvent = (event: string) => {
        const data = event
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n')
            .trim();
        if (!data || data === '[DONE]') return;

        let payload: any;
        try {
            payload = JSON.parse(data);
        } catch {
            throw new Error('The model returned an invalid response stream.');
        }
        const error = streamError(payload);
        if (error) throw error;

        const delta = chatContent(payload?.choices?.[0]?.delta?.content);
        if (delta) {
            content += delta;
            onContent?.(content);
        }
    };

    while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        buffer = buffer.replace(/\r\n/g, '\n');

        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0) {
            processEvent(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf('\n\n');
        }
        if (done) break;
    }

    if (buffer.trim()) processEvent(buffer);
    if (!content) throw new Error('The model returned an empty response.');
    return content;
}

export async function sendModernChat(
    settings: ModernSettings,
    character: ModernCharacter,
    messages: ModernMessage[],
    draft: string,
    onContent?: (content: string) => void,
    signal?: AbortSignal
): Promise<string> {
    if (settings.textProvider !== 'grok-cli') {
        if (!settings.openrouterKey) throw new Error('Enter your OpenRouter API key in Settings.');
        if (!settings.openrouterModel) throw new Error('Select an OpenRouter model in Settings.');
    }
    const preview = createChatPreview(settings, character, messages, draft);
    const response = await fetch(preview.url, {
        method: 'POST',
        headers: preview.headers,
        body: JSON.stringify(preview.body),
        signal
    });
    if (!response.ok) {
        await responsePayload(response);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('text/event-stream')) {
        return readChatEventStream(response, onContent);
    }

    // Keep a JSON fallback for gateways or test doubles that ignore `stream: true`.
    const payload = await responsePayload(response);
    const error = streamError(payload);
    if (error) throw error;
    const content = chatContent(payload?.choices?.[0]?.message?.content);
    if (!content) throw new Error('The model returned an empty response.');
    onContent?.(content);
    return content;
}

export async function sendUtilityRequest(
    settings: ModernSettings,
    messages: Array<{ role: string; content: string }>,
    options: { model?: string; temperature?: number; maxTokens?: number } = {}
): Promise<string> {
    if (settings.textProvider === 'grok-cli') {
        const payload = await jsonRequest('/api/experimental/grok/chat', {
            method: 'POST',
            body: JSON.stringify({ model: settings.grokModel || '', messages })
        });
        const content = chatContent(payload?.choices?.[0]?.message?.content).trim();
        if (!content) throw new Error('Grok returned an empty response.');
        return content;
    }
    if (!settings.openrouterKey) throw new Error('Enter your OpenRouter API key in Settings.');
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settings.openrouterKey}`,
            'HTTP-Referer': window.location.href,
            'X-Title': 'Wink'
        },
        body: JSON.stringify({
            model: options.model || settings.openrouterModel,
            messages,
            temperature: options.temperature ?? 0.4,
            max_tokens: options.maxTokens ?? 1200
        })
    });
    const payload = await responsePayload(response);
    // Callers replace a draft, prompt, or memory with this text, so an empty reply is an error
    // rather than an empty result that would wipe what the user had.
    const content = chatContent(payload?.choices?.[0]?.message?.content).trim();
    if (!content) throw new Error('The model returned an empty response.');
    return content;
}

export async function fetchOpenRouterModels(settings: ModernSettings): Promise<string[]> {
    const response = await fetch('https://openrouter.ai/api/v1/models', {
        headers: settings.openrouterKey
            ? { Authorization: `Bearer ${settings.openrouterKey}` }
            : undefined
    });
    const payload = await responsePayload(response);
    return (payload?.data || [])
        .map((model: any) => String(model?.id || ''))
        .filter(Boolean)
        .sort((a: string, b: string) => a.localeCompare(b));
}

function parseModels(payload: any): string[] {
    if (Array.isArray(payload)) {
        return payload
            .map((item) =>
                typeof item === 'string'
                    ? item
                    : item?.name || item?.title || item?.filename || item?.path || ''
            )
            .filter(Boolean);
    }
    if (Array.isArray(payload?.models)) return parseModels(payload.models);
    if (Array.isArray(payload?.files)) return parseModels(payload.files);
    if (payload && typeof payload === 'object') {
        for (const value of Object.values(payload)) {
            if (Array.isArray(value)) {
                const parsed = parseModels(value);
                if (parsed.length) return parsed;
            }
        }
    }
    return [];
}

// A SwarmUI session belongs to one server. It is kept with that server's URL, so changing the
// URL starts a new session, and it is discarded after a failed request.
let swarmSession: { baseUrl: string; sessionId: string } | null = null;

async function getSwarmSession(settings: ModernSettings): Promise<string> {
    const baseUrl = normalizeBaseUrl(settings.swarmUrl);
    const payload = await jsonRequest(`${baseUrl}/API/GetNewSession`, {
        method: 'POST',
        body: '{}'
    });
    swarmSession = { baseUrl, sessionId: payload.session_id };
    return swarmSession.sessionId;
}

async function ensureSwarmSession(settings: ModernSettings): Promise<string> {
    const baseUrl = normalizeBaseUrl(settings.swarmUrl);
    if (swarmSession?.baseUrl === baseUrl) return swarmSession.sessionId;
    return getSwarmSession(settings);
}

export async function fetchProviderModels(
    provider: string,
    settings: ModernSettings
): Promise<string[]> {
    if (provider === 'openrouter') {
        if (!settings.openrouterKey) throw new Error('Enter your OpenRouter API key first.');
        const response = await fetch('https://openrouter.ai/api/v1/images/models', {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${settings.openrouterKey}` }
        });
        const payload = await responsePayload(response);
        return (payload?.data || [])
            .map((model: any) => String(model?.id || ''))
            .filter(Boolean)
            .sort((a: string, b: string) => a.localeCompare(b));
    }
    if (provider === 'comfy') {
        const response = await fetch(`${normalizeBaseUrl(settings.comfyUrl)}/models/checkpoints`, {
            cache: 'no-store'
        });
        return parseModels(await responsePayload(response));
    }
    if (provider === 'nanogpt') {
        const payload = await jsonRequest('/api/nanogpt/images/models', {
            method: 'POST',
            body: JSON.stringify({ baseUrl: settings.nanogptUrl, apiKey: settings.nanogptKey })
        });
        return parseModels(payload?.data || payload);
    }

    const sessionId = await ensureSwarmSession(settings);
    const payload = await jsonRequest(`${normalizeBaseUrl(settings.swarmUrl)}/API/ListModels`, {
        method: 'POST',
        body: JSON.stringify({ session_id: sessionId, path: '', depth: 2 })
    });
    return parseModels(payload);
}

export async function persistRemoteMedia(url: string): Promise<string> {
    if (url.startsWith('/app/media/')) return url;
    if (url.startsWith('data:')) {
        const payload = await jsonRequest('/api/media/store', {
            method: 'POST',
            body: JSON.stringify({ dataUrl: url })
        });
        return payload.url;
    }
    const parsed = new URL(url, window.location.href);
    const host = parsed.hostname.toLowerCase();
    const isLocal =
        ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(host) ||
        host.endsWith('.local') ||
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host);
    if (isLocal) {
        const response = await fetch(parsed.toString());
        if (!response.ok) throw new Error(`Could not fetch generated media (${response.status}).`);
        const blob = await response.blob();
        return uploadMedia(
            new File([blob], 'generated-image.png', { type: blob.type || 'image/png' })
        );
    }
    const payload = await jsonRequest('/api/media/import-remote', {
        method: 'POST',
        body: JSON.stringify({ url })
    });
    return payload.url;
}

export async function uploadMedia(file: File): Promise<string> {
    const form = new FormData();
    form.append('file', file);
    const response = await fetch('/api/media/upload', { method: 'POST', body: form });
    return (await responsePayload(response)).url;
}

export interface GenerateOptions {
    prompt: string;
    negativePrompt?: string;
    batchCount?: number;
    width?: number;
    height?: number;
    steps?: number;
    cfgScale?: number;
    sampler?: string;
    scheduler?: string;
    seedMode?: string;
    baseSeed?: number;
    model?: string;
    loras?: Array<{ name: string; weight: number }>;
}

function activeLoras(options: GenerateOptions) {
    return (options.loras || []).filter((lora) => lora?.name?.trim());
}

function randomSeed(): number {
    const words = crypto.getRandomValues(new Uint32Array(1));
    return Math.max(1, words[0]);
}

function seedFor(options: GenerateOptions, index: number): number {
    const base = Number(options.baseSeed) || 1;
    if (options.seedMode === 'fixed') return base;
    if (options.seedMode === 'increment') return base + index;
    return randomSeed();
}

async function generateSwarm(settings: ModernSettings, options: GenerateOptions) {
    if (!options.model && !settings.swarmModel) throw new Error('Select a SwarmUI model first.');
    const sessionId = await ensureSwarmSession(settings);
    const body: Record<string, unknown> = {
        session_id: sessionId,
        images: options.batchCount || 1,
        batchsize: String(options.batchCount || 1),
        prompt: options.prompt,
        negativeprompt: options.negativePrompt || 'bad quality, worst quality',
        model: options.model || settings.swarmModel,
        width: options.width || settings.imgWidth,
        height: options.height || settings.imgHeight,
        steps: options.steps || settings.steps,
        cfgscale: options.cfgScale || settings.cfgScale,
        sampler_name: normalizeSwarmSampler(options.sampler || settings.sampler),
        scheduler: normalizeImageScheduler(options.scheduler || settings.scheduler),
        seed: options.seedMode === 'random' ? -1 : Number(options.baseSeed) || 1,
        aspectratio: 'Custom',
        automaticvae: true
    };
    const loras = activeLoras(options);
    if (loras.length) {
        body.loras = loras.map((lora) => lora.name.trim()).join(',');
        body.loraweights = loras.map((lora) => String(lora.weight)).join(',');
    }
    let payload: any;
    try {
        payload = await jsonRequest(
            `${normalizeBaseUrl(settings.swarmUrl)}/API/GenerateText2Image`,
            {
                method: 'POST',
                body: JSON.stringify(body)
            }
        );
    } catch (error) {
        // The session may have expired on the server, so the next request starts a new one.
        swarmSession = null;
        throw error;
    }
    const images = payload.images || payload.outputs || [];
    const baseUrl = normalizeBaseUrl(settings.swarmUrl);
    return images.map((item: any) => {
        const value = typeof item === 'string' ? item : item.url || item.image;
        return {
            url: /^(https?:|data:)/i.test(value)
                ? value
                : `${baseUrl}/${String(value).replace(/^\//, '')}`
        };
    });
}

function comfyWorkflow(settings: ModernSettings, options: GenerateOptions, seed: number) {
    const model = options.model || settings.comfyModel;
    // Each LoRA loader takes the model and CLIP from the node before it; the sampler and prompt
    // encoders use whichever node comes last.
    const loraNodes: Record<string, unknown> = {};
    let source = '1';
    activeLoras(options).forEach((lora, index) => {
        const id = String(10 + index);
        loraNodes[id] = {
            class_type: 'LoraLoader',
            inputs: {
                lora_name: lora.name.trim(),
                strength_model: lora.weight,
                strength_clip: lora.weight,
                model: [source, 0],
                clip: [source, 1]
            }
        };
        source = id;
    });
    return {
        1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: model } },
        ...loraNodes,
        2: { class_type: 'CLIPTextEncode', inputs: { text: options.prompt, clip: [source, 1] } },
        3: {
            class_type: 'CLIPTextEncode',
            inputs: {
                text: options.negativePrompt || 'bad quality, worst quality',
                clip: [source, 1]
            }
        },
        4: {
            class_type: 'EmptyLatentImage',
            inputs: {
                width: options.width || settings.imgWidth,
                height: options.height || settings.imgHeight,
                batch_size: 1
            }
        },
        5: {
            class_type: 'KSampler',
            inputs: {
                seed,
                steps: options.steps || settings.steps,
                cfg: options.cfgScale || settings.cfgScale,
                sampler_name: normalizeSwarmSampler(options.sampler || settings.sampler),
                scheduler: normalizeImageScheduler(options.scheduler || settings.scheduler),
                denoise: 1,
                model: [source, 0],
                positive: ['2', 0],
                negative: ['3', 0],
                latent_image: ['4', 0]
            }
        },
        6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
        7: { class_type: 'SaveImage', inputs: { filename_prefix: 'Wink', images: ['6', 0] } }
    };
}

async function waitForComfy(baseUrl: string, promptId: string, timeoutMs = 180000): Promise<any> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        const payload = await jsonRequest(`${baseUrl}/history/${encodeURIComponent(promptId)}`);
        const entry = payload[promptId];
        if (!entry) continue;
        for (const output of Object.values(entry.outputs || {}) as any[]) {
            if (output?.images?.[0]) return output.images[0];
        }
        if (entry.status?.status_str === 'error') {
            const failure = (entry.status.messages || []).find(
                (message: any) => message?.[0] === 'execution_error'
            )?.[1];
            throw new Error(
                failure?.exception_message
                    ? `ComfyUI generation failed: ${String(failure.exception_message).trim()}`
                    : 'ComfyUI generation failed.'
            );
        }
    }
    throw new Error('Timed out waiting for ComfyUI.');
}

async function generateComfy(settings: ModernSettings, options: GenerateOptions) {
    if (!options.model && !settings.comfyModel)
        throw new Error('Select a ComfyUI checkpoint first.');
    const baseUrl = normalizeBaseUrl(settings.comfyUrl);
    const results = [];
    for (let index = 0; index < (options.batchCount || 1); index += 1) {
        const seed = seedFor(options, index);
        const queued = await jsonRequest(`${baseUrl}/prompt`, {
            method: 'POST',
            body: JSON.stringify({
                client_id: crypto.randomUUID(),
                prompt: comfyWorkflow(settings, options, seed)
            })
        });
        const image = await waitForComfy(baseUrl, queued.prompt_id);
        const params = new URLSearchParams({
            filename: image.filename || '',
            subfolder: image.subfolder || '',
            type: image.type || 'output'
        });
        results.push({ url: `${baseUrl}/view?${params}`, seed });
    }
    return results;
}

// The first MOSS run loads a 9B text encoder as well as the model, which can take minutes.
const COMFY_MOSS_TIMEOUT_MS = 10 * 60 * 1000;

/** Runs the experimental MOSS workflow unchanged except for its prompt text and a fresh seed. */
export async function generateComfyMoss(settings: ModernSettings, text: string) {
    const baseUrl = normalizeBaseUrl(settings.comfyUrl);
    if (!baseUrl) throw new Error('Enter the ComfyUI URL first.');
    const { prompt, seed } = buildComfyMossPrompt(text);
    const queued = await jsonRequest(`${baseUrl}/prompt`, {
        method: 'POST',
        body: JSON.stringify({ client_id: crypto.randomUUID(), prompt })
    });
    const image = await waitForComfy(baseUrl, queued.prompt_id, COMFY_MOSS_TIMEOUT_MS);
    const params = new URLSearchParams({
        filename: image.filename || '',
        subfolder: image.subfolder || '',
        type: image.type || 'output'
    });
    return [{ url: `${baseUrl}/view?${params}`, seed }];
}

async function generateNanoGpt(settings: ModernSettings, options: GenerateOptions) {
    if (!settings.nanogptKey) throw new Error('Enter your NanoGPT API key first.');
    const model = options.model || settings.nanogptModel;
    if (!model) throw new Error('Select a NanoGPT image model first.');
    const payload = await jsonRequest('/api/nanogpt/images', {
        method: 'POST',
        body: JSON.stringify({
            baseUrl: settings.nanogptUrl,
            apiKey: settings.nanogptKey,
            payload: {
                model,
                prompt: options.prompt,
                n: options.batchCount || 1,
                size: `${options.width || settings.imgWidth}x${options.height || settings.imgHeight}`,
                quality: settings.nanogptQuality
            }
        })
    });
    const data = payload.data || payload.images || [];
    return data
        .map((item: any) => ({ url: typeof item === 'string' ? item : item.url || item.b64_json }))
        .filter((item: any) => item.url)
        .map((item: any) => ({
            ...item,
            url:
                item.url.startsWith?.('http') || item.url.startsWith?.('data:')
                    ? item.url
                    : `data:image/png;base64,${item.url}`
        }));
}

async function generateOpenRouter(settings: ModernSettings, options: GenerateOptions) {
    if (!settings.openrouterKey) throw new Error('Enter your OpenRouter API key first.');
    const model = options.model || settings.openrouterImageModel;
    if (!model) throw new Error('Select an OpenRouter image model first.');

    const results: Array<{ url: string }> = [];
    const batchCount = Math.max(1, Number(options.batchCount) || 1);
    for (let index = 0; index < batchCount; index += 1) {
        try {
            const response = await fetch('https://openrouter.ai/api/v1/images', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${settings.openrouterKey}`,
                    'HTTP-Referer': window.location.href,
                    'X-Title': 'Wink'
                },
                body: JSON.stringify({ model, prompt: options.prompt, n: 1 })
            });
            const payload = await responsePayload(response);
            const images = Array.isArray(payload?.data) ? payload.data : [];
            for (const image of images) {
                const value = typeof image === 'string' ? image : image?.url || image?.b64_json;
                if (!value) continue;
                results.push({
                    url:
                        String(value).startsWith('http') || String(value).startsWith('data:')
                            ? String(value)
                            : `data:${image?.media_type || 'image/png'};base64,${value}`
                });
            }
        } catch (error) {
            // Keep the images already generated. Stop here rather than spend more requests on a
            // failure that is likely to repeat, and report the error only if nothing was produced.
            if (!results.length) throw error;
            break;
        }
    }
    if (!results.length) throw new Error('OpenRouter returned no images.');
    return results;
}

export async function generateImages(settings: ModernSettings, options: GenerateOptions) {
    const images = await generateWithProvider(settings, options);
    // An empty result is a failure. Without this check the job would be saved as completed.
    if (!images.length) throw new Error('The image provider returned no images.');
    return images;
}

function generateWithProvider(settings: ModernSettings, options: GenerateOptions) {
    const provider = settings.imageProvider;
    if (provider === 'comfy') return generateComfy(settings, options);
    if (provider === 'nanogpt') return generateNanoGpt(settings, options);
    if (provider === 'openrouter') return generateOpenRouter(settings, options);
    return generateSwarm(settings, options);
}

const GENERATOR_ASSET_PAGE_SIZE = 100;

/** Loads one page of generated media, newest first. Pass the previous page's cursor for older items. */
export async function fetchGeneratorAssets(
    cursor: number | null = null
): Promise<{ assets: GeneratorAsset[]; nextCursor: number | null }> {
    const params = new URLSearchParams({ limit: String(GENERATOR_ASSET_PAGE_SIZE) });
    if (cursor) params.set('cursor', String(cursor));
    const payload = await jsonRequest(`/api/generator/assets?${params}`);
    return {
        assets: payload.assets || [],
        nextCursor: Number.isSafeInteger(payload.nextCursor) ? payload.nextCursor : null
    };
}

export async function fetchGeneratorHistory(): Promise<{
    jobs: GeneratorJob[];
    assets: GeneratorAsset[];
    assetsCursor: number | null;
}> {
    const [jobs, assets] = await Promise.all([
        jsonRequest('/api/generator/jobs?limit=100'),
        fetchGeneratorAssets()
    ]);
    return { jobs: jobs.jobs || [], assets: assets.assets, assetsCursor: assets.nextCursor };
}

export async function fetchGeneratorAssetSummary(): Promise<{
    total: number;
    images: number;
    videos: number;
}> {
    const payload = await jsonRequest('/api/generator/assets/summary');
    const count = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : 0);
    return {
        total: count(payload.total),
        images: count(payload.images),
        videos: count(payload.videos)
    };
}

export async function deleteGeneratorAsset(assetId: number): Promise<void> {
    await jsonRequest(`/api/generator/assets/${assetId}`, { method: 'DELETE' });
}

export async function createGeneratorJob(input: Record<string, unknown>): Promise<GeneratorJob[]> {
    const payload = await jsonRequest('/api/generator/jobs', {
        method: 'POST',
        body: JSON.stringify({ jobs: [input] })
    });
    return payload.jobs || [];
}

export async function updateGeneratorJob(id: number, patch: Record<string, unknown>): Promise<any> {
    return jsonRequest(`/api/generator/jobs/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
    });
}

export async function saveGeneratedJobAssets(
    job: GeneratorJob,
    results: Array<{ url: string; seed?: number }>,
    request: Record<string, unknown>,
    options: { mediaType?: 'image' | 'video'; source?: string } = {}
) {
    const assets = [];
    for (const result of results) {
        assets.push({
            mediaType: options.mediaType || 'image',
            url: await persistRemoteMedia(result.url),
            width: request.width,
            height: request.height,
            source: options.source || job.source,
            metadata: { seed: result.seed, model: job.providerModel || '' }
        });
    }
    return updateGeneratorJob(job.id, {
        status: 'completed',
        completedAt: new Date().toISOString(),
        assets
    });
}

export async function updateProfile(input: Record<string, unknown>) {
    return jsonRequest('/api/auth/profile', { method: 'PATCH', body: JSON.stringify(input) });
}

export async function fetchAdminUsers() {
    return (await jsonRequest('/api/admin/users')).users || [];
}

export async function createAdminUser(username: string, password: string) {
    return (
        await jsonRequest('/api/admin/users', {
            method: 'POST',
            body: JSON.stringify({ username, password })
        })
    ).user;
}

export async function updateAdminCredits(userId: number, credits: number) {
    return jsonRequest(`/api/admin/users/${userId}/credits`, {
        method: 'PATCH',
        body: JSON.stringify({ credits })
    });
}

export async function importCharacterCard(file: File) {
    const form = new FormData();
    form.append('file', file);
    const response = await fetch('/api/characters/import-card', { method: 'POST', body: form });
    return responsePayload(response);
}

export async function fetchPublicCharacters(
    query = '',
    sort: 'newest' | 'popular' | 'name' = 'newest',
    offset = 0
): Promise<{ characters: PublicCharacter[]; hasMore: boolean }> {
    const params = new URLSearchParams({ sort });
    if (query.trim()) params.set('q', query.trim());
    if (offset > 0) params.set('offset', String(offset));
    const payload = await jsonRequest(`/api/characters/browse?${params}`);
    return { characters: payload.characters || [], hasMore: payload.hasMore === true };
}

export async function generateAdminCharacter(input: {
    apiKey: string;
    model: string;
    referenceCharacterIds: number[];
    brief: string;
}): Promise<GeneratedCharacterDraft> {
    return (
        await jsonRequest('/api/admin/characters/generate', {
            method: 'POST',
            body: JSON.stringify(input)
        })
    ).draft;
}

export async function publishGeneratedCharacter(
    draft: GeneratedCharacterDraft
): Promise<PublicCharacter> {
    return (
        await jsonRequest('/api/admin/characters/publish', {
            method: 'POST',
            body: JSON.stringify({ draft })
        })
    ).character;
}

export async function publishCharacter(character: ModernCharacter): Promise<PublicCharacter> {
    const payload = {
        sourceCharacterId: character.id,
        name: character.name,
        avatar: character.avatar,
        thumbnail: character.thumbnail,
        description: character.description,
        appearance: character.appearance,
        background: character.background,
        greeting: character.greeting,
        systemPrompt: character.systemPrompt,
        contextMessageCount: character.contextMessageCount
    };
    return (
        await jsonRequest('/api/characters/publish', {
            method: 'POST',
            body: JSON.stringify({ character: payload })
        })
    ).character;
}

export async function importPublicCharacter(publicationId: number): Promise<PublicCharacter> {
    return (await jsonRequest(`/api/characters/browse/${publicationId}/import`, { method: 'POST' }))
        .character;
}

export async function unpublishCharacter(publicationId: number): Promise<void> {
    await jsonRequest(`/api/characters/published/${publicationId}`, { method: 'DELETE' });
}

// Administrator moderation: removes a publication made by any account.
export async function removePublicCharacter(publicationId: number): Promise<void> {
    await jsonRequest(`/api/admin/public-characters/${publicationId}`, { method: 'DELETE' });
}

export async function logout() {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) throw new Error('Could not log out. Your session is still active.');
    window.location.href = '/';
}

export async function generateSpeech(
    settings: ModernSettings,
    text: string
): Promise<HTMLAudioElement> {
    if (!settings.openrouterKey) {
        throw new Error('Read aloud uses OpenRouter. Enter your OpenRouter API key in Settings.');
    }
    const response = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settings.openrouterKey}`
        },
        body: JSON.stringify({
            model: settings.openrouterTtsModel,
            voice: settings.ttsVoiceId,
            input: text,
            response_format: 'mp3'
        })
    });
    if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(
            payload?.error?.message || `Text-to-speech generation failed (${response.status}).`
        );
    }
    const url = URL.createObjectURL(await response.blob());
    const audio = new Audio(url);
    // The clip is played once, so its blob is released when playback ends or is replaced.
    const release = () => URL.revokeObjectURL(url);
    audio.addEventListener('ended', release, { once: true });
    audio.addEventListener('pause', release, { once: true });
    try {
        await audio.play();
    } catch (error) {
        release();
        throw error;
    }
    return audio;
}
