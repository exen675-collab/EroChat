import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHAT_CONTEXT_LIMIT } from '../chat-request.js';
import type { BootstrapUser } from '../auth.js';
import { activeChat, allChats, changeChatMessages, createChat, switchChat } from './chats.js';
import { sceneMessages } from './image-prompt.js';
import { getAssistantReadableText, getAssistantVisibleText } from '../utils.js';
import {
    createChatPreview,
    deleteGeneratorAsset,
    fetchGeneratorAssets,
    fetchGeneratorHistory,
    generateSpeech,
    sendModernChat,
    sendUtilityRequest
} from './api.js';
import { runComfyMossGeneration, runMediaGeneration } from './media-generation.js';
import { recordPromptUsage } from './stats.js';
import { buildSuggestionMessages, parseSuggestions } from './suggestions.js';
import { greetingMessage, selectReplyVersion, succeedingVersion } from './reply-versions.js';
import { chatMediaPreset } from './media-presets.js';
import { useDatabaseState } from './useDatabaseState.js';
import type {
    GeneratorJob,
    MemorySnapshot,
    ModernCharacter,
    ModernMessage,
    ModernPersistedState,
    ModernSettings,
    MediaJobSource,
    ViewId
} from './types.js';

export interface Notice {
    id: string;
    message: string;
    type: 'success' | 'error' | 'warning' | 'info';
}

function id(): string {
    return crypto.randomUUID();
}

function viewFromHash(): ViewId | null {
    const value = window.location.hash.replace('#', '').toLowerCase();
    return ['chat', 'characters', 'browse', 'generator', 'gallery', 'stats'].includes(value)
        ? (value as ViewId)
        : null;
}

// Sent with the request only; it never becomes a chat message.
const CONTINUE_INSTRUCTION =
    '[Continue your last reply from exactly where it ends. Do not repeat what you already wrote, and do not write for me.]';

function textModelLabel(settings: ModernSettings): string {
    return settings.textProvider === 'grok-cli'
        ? `grok-cli/${settings.grokModel || 'default'}`
        : settings.openrouterModel;
}

const TEXT_UPGRADE_MODEL = 'deepseek/deepseek-v4-flash';
const UPGRADE_INSTRUCTIONS: Record<string, string> = {
    minimal: 'Fix grammar, spelling, punctuation, and obvious wording errors only.',
    normal: 'Improve grammar, clarity, sentence structure, flow, and wording while preserving tone.',
    full: 'Rewrite this into a stronger, more polished and moderately more detailed version.'
};

function buildUpgradeMessages(draft: string, messages: ModernMessage[], mode: string) {
    return [
        {
            role: 'system',
            content:
                'Rewrite a user draft for the current conversation. Preserve names, intent, and tone. Return only the upgraded draft.'
        },
        {
            role: 'user',
            content: `Instruction: ${UPGRADE_INSTRUCTIONS[mode] || UPGRADE_INSTRUCTIONS.normal}\n\nRecent conversation:\n${messages
                .slice(-10)
                .map((message) => `${message.role}: ${getAssistantVisibleText(message.content)}`)
                .join('\n\n')}\n\nDraft:\n${draft.trim()}`
        }
    ];
}

const EDITABLE_CHARACTER_FIELDS = [
    'name',
    'avatar',
    'thumbnail',
    'description',
    'appearance',
    'background',
    'greeting',
    'userInfo',
    'systemPrompt',
    'contextMessageCount'
] as const;

function editableCharacterFields(character: ModernCharacter): Partial<ModernCharacter> {
    const fields: Partial<ModernCharacter> = {};
    for (const field of EDITABLE_CHARACTER_FIELDS) {
        if (field in character) {
            (fields as Record<string, unknown>)[field] = character[field];
        }
    }
    return fields;
}

function removeMessages(
    state: ModernPersistedState,
    characterId: string,
    chatId: string,
    messageIds: Set<string>
): ModernPersistedState {
    return {
        ...state,
        characters: state.characters.map((character) =>
            character.id === characterId
                ? changeChatMessages(character, chatId, (messages) =>
                      messages.filter((message) => !messageIds.has(message.id))
                  )
                : character
        )
    };
}

function syncCurrentMessages(state: ModernPersistedState, messages: ModernMessage[]) {
    return {
        ...state,
        characters: state.characters.map((character) =>
            character.id === state.currentCharacterId ? { ...character, messages } : character
        )
    };
}

export function useModernController(initialUser: BootstrapUser) {
    const { data, setData, persistence } = useDatabaseState(initialUser.id);
    // The account can be renamed from Settings, so the signed-in user is kept as state.
    const [user, setUser] = useState(initialUser);
    const updateUser = useCallback((patch: Partial<BootstrapUser>) => {
        setUser((current) => ({ ...current, ...patch, id: current.id }));
    }, []);
    const [generatorJobs, setGeneratorJobs] = useState<any[]>([]);
    const [generatorAssets, setGeneratorAssets] = useState<any[]>([]);
    // Cursor for the next page of older generated media; null once everything is loaded.
    const [olderAssetsCursor, setOlderAssetsCursor] = useState<number | null>(null);
    const [loadingOlderAssets, setLoadingOlderAssets] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    // Unsent composer text per chat, kept here so it outlives the chat view.
    const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
    const [notices, setNotices] = useState<Notice[]>([]);
    const [memoryDraft, setMemoryDraft] = useState<{
        characterId: string;
        chatId: string;
        text: string;
        messageIds: string[];
        contents: string[];
    } | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    useEffect(() => {
        if (persistence.loaded) window.location.hash = data.currentView;
    }, [data.currentView, persistence.loaded]);

    useEffect(() => {
        const onHash = () => {
            const view = viewFromHash();
            if (view) setData((current) => ({ ...current, currentView: view }));
        };
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    useEffect(() => {
        void fetchGeneratorHistory()
            .then(({ jobs, assets, assetsCursor }) => {
                setGeneratorJobs(jobs);
                setGeneratorAssets(assets);
                setOlderAssetsCursor(assetsCursor);
            })
            .catch(() => undefined);
    }, []);

    const currentCharacter = useMemo(
        () =>
            data.characters.find((character) => character.id === data.currentCharacterId) ||
            data.characters[0],
        [data.characters, data.currentCharacterId]
    );
    const messages = currentCharacter?.messages || [];
    const chatId = currentCharacter && activeChat(currentCharacter).chatId;
    const contextFull =
        messages.filter((message) => !message.archivedFromModelContext).length + 2 >
        CHAT_CONTEXT_LIMIT;

    const notify = useCallback((message: string, type: Notice['type'] = 'info') => {
        const notice = { id: id(), message, type };
        setNotices((current) => [...current, notice]);
        window.setTimeout(
            () => setNotices((current) => current.filter((item) => item.id !== notice.id)),
            5000
        );
    }, []);

    const dismissNotice = useCallback((noticeId: string) => {
        setNotices((current) => current.filter((item) => item.id !== noticeId));
    }, []);

    const setView = useCallback((view: ViewId) => {
        setData((current) => {
            const statistics = { ...(current.statistics || {}) };
            statistics.viewCounts = { ...(statistics.viewCounts || {}) };
            statistics.viewCounts[view] = Number(statistics.viewCounts[view] || 0) + 1;
            return { ...current, currentView: view, statistics };
        });
    }, []);

    const updateSettings = useCallback((patch: Partial<ModernSettings>) => {
        setData((current) => ({
            ...current,
            settings: { ...current.settings, ...patch }
        }));
    }, []);

    const selectCharacter = useCallback((characterId: string) => {
        setData((current) => ({
            ...current,
            characters: current.characters.map((character) =>
                character.id === characterId
                    ? { ...character, lastUsedAt: new Date().toISOString() }
                    : character
            ),
            currentCharacterId: characterId,
            currentView: 'chat'
        }));
    }, []);

    // Saving a new character makes it the active one. Editing an
    // existing character changes only the fields the editor owns, because the editor's copy can be
    // stale: replies may have streamed in, and the active character must not change.
    const saveCharacter = useCallback(
        (character: ModernCharacter) => {
            setData((current) => {
                const exists = current.characters.some((item) => item.id === character.id);
                if (exists) {
                    return {
                        ...current,
                        characters: current.characters.map((item) =>
                            item.id === character.id
                                ? { ...item, ...editableCharacterFields(character) }
                                : item
                        )
                    };
                }
                return {
                    ...current,
                    currentCharacterId: character.id,
                    characters: [
                        ...current.characters,
                        { ...character, createdAt: character.createdAt || new Date().toISOString() }
                    ]
                };
            });
            notify('Character saved.', 'success');
        },
        [notify]
    );

    const deleteCharacter = useCallback(
        (characterId: string) => {
            if (characterId === 'default') {
                notify('The default character cannot be deleted.', 'warning');
                return;
            }
            setData((current) => {
                const characters = current.characters.filter((item) => item.id !== characterId);
                return {
                    ...current,
                    characters,
                    currentCharacterId:
                        current.currentCharacterId === characterId
                            ? characters[0]?.id || 'default'
                            : current.currentCharacterId
                };
            });
            notify('Character deleted.', 'success');
        },
        [notify]
    );

    const recordUsage = useCallback(
        (
            kind: 'user' | 'assistant' | 'image' | 'generator',
            details: { model?: string; prompt?: string; count?: number } = {}
        ) => {
            setData((current) => {
                const statistics = { ...(current.statistics || {}) };
                const day = new Date().toISOString().slice(0, 10);
                statistics.dailyActivity = { ...(statistics.dailyActivity || {}) };
                const activity = {
                    messagesSent: 0,
                    assistantReplies: 0,
                    imagesGenerated: 0,
                    generatorRuns: 0,
                    ...(statistics.dailyActivity[day] || {})
                };
                const count = details.count || 1;
                if (kind === 'user') activity.messagesSent += count;
                if (kind === 'assistant') activity.assistantReplies += count;
                if (kind === 'image') activity.imagesGenerated += count;
                if (kind === 'generator') activity.generatorRuns += count;
                statistics.dailyActivity[day] = activity;
                statistics.modelUsage = {
                    text: {},
                    image: {},
                    generator: {},
                    ...(statistics.modelUsage || {})
                };
                const usageGroup =
                    kind === 'assistant'
                        ? 'text'
                        : kind === 'image'
                          ? 'image'
                          : kind === 'generator'
                            ? 'generator'
                            : null;
                if (usageGroup && details.model) {
                    statistics.modelUsage[usageGroup] = {
                        ...(statistics.modelUsage[usageGroup] || {})
                    };
                    statistics.modelUsage[usageGroup][details.model] =
                        Number(statistics.modelUsage[usageGroup][details.model] || 0) + count;
                }
                if (details.prompt) {
                    statistics.promptUsage = recordPromptUsage(
                        statistics.promptUsage,
                        details.prompt,
                        kind
                    );
                }
                statistics.lastUpdatedAt = new Date().toISOString();
                return { ...current, statistics };
            });
        },
        []
    );

    const upsertGeneratorJob = useCallback((job: any) => {
        setGeneratorJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
    }, []);

    const updateMessageMedia = useCallback(
        (characterId: string, chatId: string, messageId: string, patch: Partial<ModernMessage>) => {
            setData((current) => ({
                ...current,
                characters: current.characters.map((character) =>
                    character.id === characterId
                        ? changeChatMessages(character, chatId, (messages) =>
                              messages.map((message) =>
                                  message.id === messageId ? { ...message, ...patch } : message
                              )
                          )
                        : character
                )
            }));
        },
        []
    );

    const generateMessageMedia = useCallback(
        async (
            character: ModernCharacter,
            messageId: string,
            scene: Pick<ModernMessage, 'role' | 'content'>[],
            source: MediaJobSource
        ) => {
            const preset = chatMediaPreset(data.generatorPrefs, character);
            updateMessageMedia(character.id, activeChat(character).chatId, messageId, {
                mediaStatus: 'queued',
                mediaError: null
            });
            try {
                const settings = data.settings;
                const model = settings.imagePromptModel?.trim();
                const prompt = await sendUtilityRequest(
                    {
                        ...settings,
                        textProvider: settings.imagePromptProvider || settings.textProvider,
                        grokModel: model || settings.grokModel
                    },
                    sceneMessages(character, scene),
                    { model, maxTokens: 400 }
                );
                const input = {
                    settings: data.settings,
                    prompt,
                    source,
                    characterId: character.id,
                    messageId,
                    onJobChange: (job: GeneratorJob) => {
                        upsertGeneratorJob(job);
                        updateMessageMedia(character.id, activeChat(character).chatId, messageId, {
                            mediaJobId: job.id,
                            mediaStatus: job.status,
                            mediaError: job.errorMessage || null
                        });
                    }
                };
                const result = data.settings.comfyMossWorkflow
                    ? await runComfyMossGeneration(input)
                    : await runMediaGeneration({ ...input, preset });
                const asset = result.assets[0];
                if (!asset) throw new Error('The media job completed without an asset.');
                updateMessageMedia(character.id, activeChat(character).chatId, messageId, {
                    imageUrl: asset.mediaType === 'image' ? asset.url : null,
                    videoUrl: asset.mediaType === 'video' ? asset.url : null,
                    mediaJobId: result.job.id,
                    mediaStatus: 'completed',
                    mediaError: null
                });
                setGeneratorAssets((current) => [
                    ...result.assets,
                    ...current.filter(
                        (item) => !result.assets.some((assetItem) => assetItem.id === item.id)
                    )
                ]);
                recordUsage('image', {
                    model: result.job.providerModel,
                    prompt,
                    count: result.assets.length
                });
            } catch (error) {
                const message = (error as Error).message;
                updateMessageMedia(character.id, activeChat(character).chatId, messageId, {
                    mediaStatus: 'failed',
                    mediaError: message
                });
                notify(
                    source === 'chat' ? `Reply created, but its media failed: ${message}` : message,
                    source === 'chat' ? 'warning' : 'error'
                );
            }
        },
        [
            data.generatorPrefs,
            data.settings,
            notify,
            recordUsage,
            updateMessageMedia,
            upsertGeneratorJob
        ]
    );

    const chatAbortRef = useRef<AbortController | null>(null);

    /** Streams an assistant reply into `assistant`, which must already be in the chat. */
    const streamReply = useCallback(
        async (
            character: ModernCharacter,
            history: ModernMessage[],
            content: string,
            assistant: ModernMessage,
            previousReplies: ModernMessage[] = []
        ) => {
            const characterId = character.id;
            const abort = new AbortController();
            chatAbortRef.current = abort;
            let streamed = '';
            // Earlier replies stay in the chat until their replacement has content, so reloading
            // mid-regeneration still shows the original reply.
            const retirePreviousReplies = () => {
                if (previousReplies.length === 0) return;
                const retired = new Set(previousReplies.map((message) => message.id));
                setData((current) =>
                    removeMessages(current, characterId, activeChat(character).chatId, retired)
                );
            };
            setBusy('chat');
            try {
                const raw = await sendModernChat(
                    data.settings,
                    character,
                    history,
                    content,
                    (streamedContent) => {
                        streamed = streamedContent;
                        updateMessageMedia(
                            characterId,
                            activeChat(character).chatId,
                            assistant.id,
                            {
                                content: streamedContent,
                                isStreaming: true
                            }
                        );
                    },
                    abort.signal
                );
                updateMessageMedia(characterId, activeChat(character).chatId, assistant.id, {
                    content: raw,
                    isStreaming: false
                });
                retirePreviousReplies();
                recordUsage('assistant', { model: textModelLabel(data.settings) });
                if (data.settings.enableImageGeneration)
                    void generateMessageMedia(
                        character,
                        assistant.id,
                        [
                            ...history.slice(-1),
                            { role: 'user', content },
                            { role: 'assistant', content: raw }
                        ],
                        'chat'
                    );
                return true;
            } catch (error) {
                const stopped = abort.signal.aborted;
                if (stopped && streamed.trim()) {
                    // Keep what already arrived when the user stops the reply.
                    updateMessageMedia(characterId, activeChat(character).chatId, assistant.id, {
                        content: streamed,
                        isStreaming: false
                    });
                    retirePreviousReplies();
                    return true;
                }
                // Nothing usable arrived, so only the placeholder goes and earlier replies remain.
                setData((current) =>
                    removeMessages(
                        current,
                        characterId,
                        activeChat(character).chatId,
                        new Set([assistant.id])
                    )
                );
                if (!stopped) notify((error as Error).message, 'error');
                return stopped;
            } finally {
                if (chatAbortRef.current === abort) chatAbortRef.current = null;
                setBusy(null);
            }
        },
        [data.settings, generateMessageMedia, notify, recordUsage, updateMessageMedia]
    );

    const stopReply = useCallback(() => {
        chatAbortRef.current?.abort();
    }, []);

    const sendMessage = useCallback(
        async (draft: string) => {
            const content = draft.trim();
            if (!content || busy || contextFull || !currentCharacter) return false;
            const userMessage: ModernMessage = {
                id: id(),
                role: 'user',
                content,
                createdAt: new Date().toISOString()
            };
            const assistant: ModernMessage = {
                id: id(),
                role: 'assistant',
                content: '',
                createdAt: new Date().toISOString(),
                isStreaming: true
            };
            const characterId = currentCharacter.id;
            setData((current) => ({
                ...current,
                characters: current.characters.map((character) =>
                    character.id === characterId
                        ? {
                              ...character,
                              lastUsedAt: userMessage.createdAt,
                              messages: [...character.messages, userMessage, assistant]
                          }
                        : character
                )
            }));
            recordUsage('user', { prompt: content });
            return streamReply(currentCharacter, messages, content, assistant);
        },
        [busy, contextFull, currentCharacter, messages, recordUsage, streamReply]
    );

    /** Extends the last reply where it ends, e.g. after it was cut off or stopped. */
    const continueReply = useCallback(async () => {
        const last = messages.at(-1);
        if (
            busy ||
            !currentCharacter ||
            last?.role !== 'assistant' ||
            last.archivedFromModelContext ||
            !last.content.trim()
        ) {
            return false;
        }
        const character = currentCharacter;
        const original = last.content;
        const extended = (addition: string) =>
            addition
                ? `${original.trimEnd()}${/^\s/.test(addition) ? '' : ' '}${addition}`
                : original;
        const abort = new AbortController();
        chatAbortRef.current = abort;
        let streamed = '';
        setBusy('chat');
        try {
            const raw = await sendModernChat(
                data.settings,
                character,
                messages,
                CONTINUE_INSTRUCTION,
                (streamedContent) => {
                    streamed = streamedContent;
                    updateMessageMedia(character.id, activeChat(character).chatId, last.id, {
                        content: extended(streamedContent)
                    });
                },
                abort.signal
            );
            const content = extended(raw);
            updateMessageMedia(character.id, activeChat(character).chatId, last.id, { content });
            recordUsage('assistant', { model: textModelLabel(data.settings) });
            if (data.settings.enableImageGeneration && !last.imageUrl && !last.videoUrl)
                void generateMessageMedia(
                    character,
                    last.id,
                    [...messages.slice(-3, -1), { ...last, content }],
                    'chat'
                );
            return true;
        } catch (error) {
            const stopped = abort.signal.aborted;
            if (stopped && streamed.trim()) return true;
            updateMessageMedia(character.id, activeChat(character).chatId, last.id, {
                content: original
            });
            if (!stopped) notify((error as Error).message, 'error');
            return stopped;
        } finally {
            if (chatAbortRef.current === abort) chatAbortRef.current = null;
            setBusy(null);
        }
    }, [
        busy,
        currentCharacter,
        data.settings,
        generateMessageMedia,
        messages,
        notify,
        recordUsage,
        updateMessageMedia
    ]);

    /** Streams a fresh reply to the last user message; the replies it supersedes are retired on success. */
    const regenerateReply = useCallback(async () => {
        if (busy || !currentCharacter) return false;
        let userIndex = messages.length - 1;
        while (userIndex >= 0 && messages[userIndex].role !== 'user') userIndex -= 1;
        if (userIndex < 0 || messages[userIndex].archivedFromModelContext) return false;
        const previousReplies = messages.slice(userIndex + 1);
        const assistant = succeedingVersion(previousReplies.at(-1), {
            id: id(),
            role: 'assistant',
            content: '',
            createdAt: new Date().toISOString(),
            isStreaming: true
        });
        setData((current) => syncCurrentMessages(current, [...messages, assistant]));
        return streamReply(
            currentCharacter,
            messages.slice(0, userIndex),
            messages[userIndex].content,
            assistant,
            previousReplies
        );
    }, [busy, currentCharacter, messages, streamReply]);

    const showReplyVersion = useCallback((messageId: string, index: number) => {
        setData((current) => ({
            ...current,
            characters: current.characters.map((character) =>
                character.id === current.currentCharacterId
                    ? {
                          ...character,
                          messages: character.messages.map((message) =>
                              message.id === messageId
                                  ? selectReplyVersion(message, index)
                                  : message
                          )
                      }
                    : character
            )
        }));
    }, []);

    const startWithGreeting = useCallback(() => {
        const greeting = currentCharacter?.greeting?.trim();
        if (!greeting || messages.length) return;
        setData((current) =>
            syncCurrentMessages(current, [
                greetingMessage(
                    id(),
                    greeting,
                    currentCharacter?.alternateGreetings,
                    new Date().toISOString()
                )
            ])
        );
    }, [
        currentCharacter?.alternateGreetings,
        currentCharacter?.greeting,
        messages.length,
        setData
    ]);

    const editMessage = useCallback((messageId: string, content: string) => {
        setData((current) => {
            const character = current.characters.find(
                (item) => item.id === current.currentCharacterId
            );
            const next = (character?.messages || []).map((message) =>
                message.id === messageId
                    ? { ...message, content, editedAt: new Date().toISOString() }
                    : message
            );
            return syncCurrentMessages(current, next);
        });
    }, []);

    const removeMessage = useCallback((messageId: string) => {
        setData((current) => {
            const character = current.characters.find(
                (item) => item.id === current.currentCharacterId
            );
            return syncCurrentMessages(
                current,
                (character?.messages || []).filter((message) => message.id !== messageId)
            );
        });
    }, []);

    const openChat = useCallback((characterId: string, targetId?: string, from?: string) => {
        const newId = id();
        setData((current) => ({
            ...current,
            currentCharacterId: characterId,
            currentView: 'chat',
            characters: current.characters.map((character) => {
                if (character.id !== characterId) return character;
                const target =
                    targetId && allChats(character).find((chat) => chat.chatId === targetId);
                const next = target
                    ? switchChat(character, target)
                    : createChat(character, newId, from);
                return { ...next, lastUsedAt: new Date().toISOString() };
            })
        }));
    }, []);
    const branchFromMessage = (messageId: string) => {
        if (currentCharacter && !busy) openChat(currentCharacter.id, undefined, messageId);
    };

    const regenerateMessageImage = useCallback(
        async (messageId: string) => {
            // `busy` is one shared slot; starting work here would overwrite a running reply's state.
            if (busy) return;
            const message = messages.find((item) => item.id === messageId);
            if (!message) return;
            const end = messages.indexOf(message) + 1;
            const scene = messages.slice(Math.max(0, end - 3), end);
            setBusy(`image:${messageId}`);
            try {
                if (currentCharacter) {
                    await generateMessageMedia(currentCharacter, messageId, scene, 'regenerate');
                }
            } finally {
                setBusy(null);
            }
        },
        [busy, currentCharacter, data.settings, generateMessageMedia, messages]
    );

    const upgradeDraft = useCallback(
        async (draft: string, mode: string) => {
            setBusy('upgrade');
            try {
                return await sendUtilityRequest(
                    data.settings,
                    buildUpgradeMessages(draft, messages, mode),
                    { model: TEXT_UPGRADE_MODEL }
                );
            } catch (error) {
                notify((error as Error).message, 'error');
                return draft;
            } finally {
                setBusy(null);
            }
        },
        [data.settings, messages, notify]
    );

    const getRequestPreview = useCallback(
        (draft: string) => createChatPreview(data.settings, currentCharacter, messages, draft),
        [currentCharacter, data.settings, messages]
    );

    const fetchSuggestions = useCallback(async () => {
        setBusy('suggestions');
        try {
            const text = await sendUtilityRequest(
                data.settings,
                buildSuggestionMessages(currentCharacter?.name || 'the character', messages)
            );
            return parseSuggestions(text);
        } catch (error) {
            notify((error as Error).message, 'error');
            return [];
        } finally {
            setBusy(null);
        }
    }, [currentCharacter?.name, data.settings, messages, notify]);

    const compressMemory = useCallback(async () => {
        if (busy || !currentCharacter) return;
        const active = messages.filter((message) => !message.archivedFromModelContext);
        const block = active.slice(0, CHAT_CONTEXT_LIMIT);
        if (!block.length) return;
        const characterId = currentCharacter.id;
        setBusy('memory');
        try {
            const text = await sendUtilityRequest(data.settings, [
                {
                    role: 'system',
                    content:
                        'Summarize this chat as a plain narrative memory. Preserve continuity, facts, emotional beats, decisions, and preferences. Return only the memory.'
                },
                {
                    role: 'user',
                    content: block
                        .map(
                            (message) =>
                                `${message.role}: ${getAssistantVisibleText(message.content)}`
                        )
                        .join('\n\n')
                }
            ]);
            // A summary that finishes after the user switched chats belongs to the chat it summarized,
            // so the draft remembers that character and is shown and accepted only there.
            setMemoryDraft({
                characterId,
                chatId: activeChat(currentCharacter).chatId,
                text,
                contents: block.map((message) => message.content),
                messageIds: block.map((message) => message.id)
            });
        } catch (error) {
            notify((error as Error).message, 'error');
        } finally {
            setBusy(null);
        }
    }, [busy, currentCharacter, data.settings, messages, notify]);

    const acceptMemory = useCallback(
        (text: string) => {
            if (!memoryDraft || !text.trim() || memoryDraft.chatId !== chatId) return;
            const ids = new Set(memoryDraft.messageIds);
            const active = messages.filter(
                (message) => !message.archivedFromModelContext && ids.has(message.id)
            );
            if (
                active.length !== ids.size ||
                active.some((message, index) => message.content !== memoryDraft.contents[index])
            ) {
                setMemoryDraft(null);
                notify(
                    'The summarized messages changed. Compress again to update the summary.',
                    'warning'
                );
                return;
            }
            const snapshot: MemorySnapshot = {
                id: id(),
                finalText: text.trim(),
                createdAt: new Date().toISOString(),
                messageIds: memoryDraft.messageIds
            };
            setData((current) => ({
                ...current,
                characters: current.characters.map((character) =>
                    character.id === memoryDraft.characterId
                        ? {
                              ...character,
                              memorySnapshots: [...(character.memorySnapshots || []), snapshot],
                              messages: character.messages.map((message) =>
                                  ids.has(message.id)
                                      ? {
                                            ...message,
                                            archivedFromModelContext: true,
                                            archivedMemorySnapshotId: snapshot.id
                                        }
                                      : message
                              )
                          }
                        : character
                )
            }));
            setMemoryDraft(null);
            notify('Memory snapshot accepted.', 'success');
        },
        [chatId, messages, memoryDraft, notify]
    );

    const updateMemory = useCallback((snapshotId: string, text: string) => {
        setData((current) => ({
            ...current,
            characters: current.characters.map((character) =>
                character.id === current.currentCharacterId
                    ? {
                          ...character,
                          memorySnapshots: (character.memorySnapshots || []).map((snapshot) =>
                              snapshot.id === snapshotId
                                  ? { ...snapshot, finalText: text.trim() }
                                  : snapshot
                          )
                      }
                    : character
            )
        }));
    }, []);

    /** Drops a memory and returns the messages it summarized to the model's context. */
    const forgetMemory = useCallback((snapshotId: string) => {
        setData((current) => ({
            ...current,
            characters: current.characters.map((character) => {
                if (character.id !== current.currentCharacterId) return character;
                const snapshot = character.memorySnapshots?.find((item) => item.id === snapshotId);
                if (!snapshot) return character;
                const summarized = new Set(snapshot.messageIds || []);
                return {
                    ...character,
                    memorySnapshots: character.memorySnapshots.filter(
                        (item) => item.id !== snapshotId
                    ),
                    messages: character.messages.map((message) =>
                        message.archivedMemorySnapshotId === snapshotId ||
                        (!message.archivedMemorySnapshotId && summarized.has(message.id))
                            ? {
                                  ...message,
                                  archivedFromModelContext: false,
                                  archivedMemorySnapshotId: undefined
                              }
                            : message
                    )
                };
            })
        }));
    }, []);

    // Memories summarize the cleared messages and are sent with every request, so they go too;
    // otherwise the fresh conversation would still recall the old one.
    const clearChat = useCallback(() => {
        setData((current) => ({
            ...current,
            characters: current.characters.map((character) =>
                character.id === current.currentCharacterId
                    ? { ...character, messages: [], memorySnapshots: [], openrouterSessionId: null }
                    : character
            )
        }));
        setMemoryDraft(null);
        notify('Chat cleared.', 'success');
    }, [notify]);

    const playTts = useCallback(
        async (message: ModernMessage) => {
            try {
                audioRef.current?.pause();
                audioRef.current = await generateSpeech(
                    data.settings,
                    getAssistantReadableText(message.content)
                );
            } catch (error) {
                notify((error as Error).message, 'error');
            }
        },
        [data.settings, notify]
    );

    const setGalleryFilters = useCallback(
        (
            patch: Partial<
                Pick<
                    ModernPersistedState,
                    | 'gallerySearchQuery'
                    | 'gallerySortOrder'
                    | 'galleryFilterCharacterId'
                    | 'gallerySourceFilter'
                >
            >
        ) => setData((current) => ({ ...current, ...patch })),
        []
    );

    const setCharacterThumbnail = useCallback((characterId: string, thumbnail: string) => {
        setData((current) => ({
            ...current,
            characters: current.characters.map((character) =>
                character.id === characterId ? { ...character, thumbnail } : character
            )
        }));
    }, []);

    const refreshGenerator = useCallback(async () => {
        try {
            const result = await fetchGeneratorHistory();
            setGeneratorJobs(result.jobs);
            setGeneratorAssets(result.assets);
            setOlderAssetsCursor(result.assetsCursor);
        } catch (error) {
            notify((error as Error).message, 'error');
        }
    }, [notify]);

    const loadOlderAssets = useCallback(async () => {
        if (!olderAssetsCursor || loadingOlderAssets) return;
        setLoadingOlderAssets(true);
        try {
            const page = await fetchGeneratorAssets(olderAssetsCursor);
            setGeneratorAssets((current) => {
                const known = new Set(current.map((asset) => asset.id));
                return [...current, ...page.assets.filter((asset) => !known.has(asset.id))];
            });
            setOlderAssetsCursor(page.nextCursor);
        } catch (error) {
            notify((error as Error).message, 'error');
        } finally {
            setLoadingOlderAssets(false);
        }
    }, [loadingOlderAssets, notify, olderAssetsCursor]);

    // Gallery items are either generated assets ("generator-<id>") or legacy saved images.
    const removeGalleryItem = useCallback(
        async (itemId: string) => {
            const match = /^generator-(\d+)$/.exec(itemId);
            try {
                if (match) {
                    const assetId = Number(match[1]);
                    await deleteGeneratorAsset(assetId);
                    setGeneratorAssets((current) =>
                        current.filter((asset) => asset.id !== assetId)
                    );
                } else {
                    setData((current) => ({
                        ...current,
                        galleryImages: current.galleryImages.filter((item) => item.id !== itemId)
                    }));
                }
                notify('Removed from the gallery.', 'success');
                return true;
            } catch (error) {
                notify((error as Error).message, 'error');
                return false;
            }
        },
        [notify]
    );

    const thumbnailImages = useMemo(
        () => [
            ...data.galleryImages,
            ...generatorAssets
                .filter((asset) => asset.mediaType === 'image')
                .map((asset) => ({
                    id: `asset-${asset.id}`,
                    characterId: asset.characterId,
                    imageUrl: asset.url,
                    createdAt: asset.createdAt
                }))
        ],
        [data.galleryImages, generatorAssets]
    );

    // Replaces everything this account has saved with a backup; it syncs like any other change.
    const restoreState = useCallback(
        (state: ModernPersistedState) => {
            setData(() => state);
            setMemoryDraft(null);
            notify('Backup restored.', 'success');
        },
        [notify, setData]
    );

    // A draft is shown only in the chat it summarizes, and waits there while the user is elsewhere.
    const visibleMemoryDraft =
        memoryDraft &&
        memoryDraft.chatId === chatId &&
        memoryDraft.characterId === currentCharacter?.id
            ? memoryDraft
            : null;

    return {
        persistence,
        restoreState,
        data,
        setData,
        user,
        updateUser,
        currentCharacter,
        messages,
        generatorJobs,
        generatorAssets,
        thumbnailImages,
        setGeneratorJobs,
        setGeneratorAssets,
        busy,
        setBusy,
        chatDrafts,
        setChatDrafts,
        notices,
        notify,
        dismissNotice,
        memoryDraft: visibleMemoryDraft,
        setMemoryDraft,
        setView,
        updateSettings,
        selectCharacter,
        saveCharacter,
        deleteCharacter,
        sendMessage,
        stopReply,
        regenerateReply,
        continueReply,
        showReplyVersion,
        startWithGreeting,
        editMessage,
        removeMessage,
        branchFromMessage,
        regenerateMessageImage,
        upgradeDraft,
        getRequestPreview,
        fetchSuggestions,
        compressMemory,
        acceptMemory,
        updateMemory,
        forgetMemory,
        openChat,
        chatId,
        contextFull,
        clearChat,
        playTts,
        setGalleryFilters,
        setCharacterThumbnail,
        refreshGenerator,
        hasOlderAssets: olderAssetsCursor !== null,
        loadingOlderAssets,
        loadOlderAssets,
        removeGalleryItem,
        recordUsage
    };
}

export type ModernController = ReturnType<typeof useModernController>;
