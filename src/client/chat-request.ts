// @ts-nocheck
import { stripProtectedSystemPromptBlocks } from './static-prompts.js';
import { getAssistantVisibleText, getActiveRawMessages } from './utils.js';

export const CHAT_CONTEXT_LIMIT = 200;

export const CHAT_REQUEST_DEFAULTS = Object.freeze({
    temperature: 0.9,
    maxTokens: 10000,
    reasoningEffort: 'medium'
});

export const OPENROUTER_REASONING_EFFORTS = Object.freeze([
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
]);

export function buildMemoryContextMessage(memorySnapshots = []) {
    const accepted = Array.isArray(memorySnapshots)
        ? memorySnapshots.filter((snapshot) => snapshot?.finalText)
        : [];

    if (accepted.length === 0) {
        return null;
    }

    return {
        role: 'system',
        content: `Accepted memory snapshots for this chat:\n\n${accepted
            .map((snapshot, index) => `${index + 1}. ${snapshot.finalText}`)
            .join('\n\n')}`
    };
}

export function canPreviewChatRequest(draftMessage, isGenerating = false) {
    return !isGenerating && String(draftMessage || '').trim().length > 0;
}

export function buildChatApiMessages({
    systemPrompt,
    historyMessages = [],
    draftMessage = '',
    contextMessageCount = 200,
    memorySnapshots = []
}) {
    void contextMessageCount;

    const nextMessages = getActiveRawMessages(historyMessages)
        .filter((message) => message && typeof message.content === 'string' && message.role)
        .map((message) => ({
            role: message.role,
            content:
                message.role === 'assistant'
                    ? getAssistantVisibleText(message.content)
                    : message.content
        }))
        .filter((message) => message.content);

    if (String(draftMessage || '').trim()) {
        nextMessages.push({
            role: 'user',
            content: String(draftMessage).trim()
        });
    }

    const memoryContextMessage = buildMemoryContextMessage(memorySnapshots);

    return [
        {
            role: 'system',
            content: stripProtectedSystemPromptBlocks(systemPrompt)
        },
        ...(memoryContextMessage ? [memoryContextMessage] : []),
        ...nextMessages.slice(-CHAT_CONTEXT_LIMIT)
    ];
}

export function buildChatRequestPreview({
    draftMessage = '',
    systemPrompt = '',
    protectedImagePromptLanguage = 'none',
    historyMessages = [],
    memorySnapshots = [],
    contextMessageCount = 200,
    openrouterKey = '',
    openrouterModel = '',
    currentUrl = '',
    temperature = CHAT_REQUEST_DEFAULTS.temperature,
    maxTokens = CHAT_REQUEST_DEFAULTS.maxTokens,
    openrouterReasoningEnabled = false,
    openrouterReasoningEffort = CHAT_REQUEST_DEFAULTS.reasoningEffort,
    openrouterSessionId = ''
}) {
    const provider = 'openrouter';
    const messages = buildChatApiMessages({
        systemPrompt,
        protectedImagePromptLanguage,
        historyMessages,
        draftMessage,
        contextMessageCount,
        memorySnapshots
    });

    const body = {
        model: openrouterModel,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true
    };

    const normalizedSessionId = String(openrouterSessionId || '')
        .trim()
        .slice(0, 256);
    if (normalizedSessionId) {
        body.session_id = normalizedSessionId;
    }

    if (openrouterReasoningEnabled) {
        body.reasoning = {
            effort: OPENROUTER_REASONING_EFFORTS.includes(openrouterReasoningEffort)
                ? openrouterReasoningEffort
                : CHAT_REQUEST_DEFAULTS.reasoningEffort,
            exclude: true
        };
    }

    const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openrouterKey}`,
        'HTTP-Referer': currentUrl,
        'X-Title': 'Wink'
    };

    return {
        provider,
        method: 'POST',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        protectedImagePromptLanguage,
        headers,
        body,
        displayText: formatChatRequestPreview({
            provider,
            method: 'POST',
            url: 'https://openrouter.ai/api/v1/chat/completions',
            headers,
            body
        })
    };
}

// The displayed preview is often copied into bug reports or chats, so the bearer token is masked.
// The request object keeps the real value for sending.
function redactAuthorizationHeader(headers: Record<string, string> = {}) {
    return Object.fromEntries(
        Object.entries(headers).map(([name, value]) =>
            name.toLowerCase() === 'authorization' ? [name, 'Bearer [redacted]'] : [name, value]
        )
    );
}

export function formatChatRequestPreview(preview) {
    const method = preview?.method || 'POST';
    const url = preview?.url || '';
    const headers = JSON.stringify(redactAuthorizationHeader(preview?.headers), null, 2);
    const body = JSON.stringify(preview?.body || {}, null, 2);

    return `${method} ${url}

Headers
${headers}

Body
${body}`;
}
