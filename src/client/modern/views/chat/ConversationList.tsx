import { allChats, activeChat } from '../../chats.js';
import { Plus, Search, UserRoundPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { getAssistantVisibleText } from '../../../utils.js';
import { sortCharactersByRecentUse } from '../../character-sort.js';
import { formatConversationTime } from '../../chat-time.js';
import { Portrait } from '../../components/character-visuals.js';
import type { Chat, ModernCharacter } from '../../types.js';
import type { ModernController } from '../../useModernController.js';

function lastActivity(character: ModernCharacter): string | undefined {
    return character.messages.at(-1)?.createdAt || character.lastUsedAt;
}

function preview(character: ModernCharacter): string {
    const last = [...character.messages].reverse().find((message) => message.content);
    if (!last) return character.greeting || character.description || 'Start a new scene';
    const text = (last.role === 'assistant' ? getAssistantVisibleText(last.content) : last.content)
        .replace(/\*/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return last.role === 'user' ? `You: ${text}` : text;
}

export function ConversationList({
    controller,
    onOpen
}: {
    controller: ModernController;
    onOpen: () => void;
}) {
    const [query, setQuery] = useState('');
    const characters = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return sortCharactersByRecentUse(controller.data.characters).filter(
            (character) =>
                !needle ||
                character.name.toLowerCase().includes(needle) ||
                allChats(character).some((chat) =>
                    chat.messages.some((message) =>
                        getAssistantVisibleText(message.content).toLowerCase().includes(needle)
                    )
                )
        );
    }, [controller.data.characters, query]);

    return (
        <section className="m-convos" aria-label="Conversations">
            <header className="m-convos__head">
                <h2>Chats</h2>
                <button
                    className="m-icon-btn"
                    aria-label="Manage characters"
                    title="Manage characters"
                    onClick={() => controller.setView('characters')}
                >
                    <UserRoundPlus size={18} strokeWidth={1.75} />
                </button>
            </header>
            <label className="m-search-field">
                <Search size={16} strokeWidth={1.75} />
                <input
                    type="search"
                    aria-label="Search chats"
                    placeholder="Search names and messages"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                />
            </label>
            <div className="m-convos__list">
                {characters.map((character) => {
                    const chats = allChats(character);
                    const selected = activeChat(character);
                    const byId = new Map(chats.map((chat) => [chat.chatId, chat]));
                    const children = new Map<string, Chat[]>();
                    for (const chat of chats) {
                        const key = chat.parentChatId || '';
                        if (!children.has(key)) children.set(key, []);
                        children.get(key)!.push(chat);
                    }
                    function renderTree(parent: string, depth: number): React.ReactNode {
                        return children.get(parent)?.map((chat) => {
                            const current =
                                character.id === controller.currentCharacter?.id &&
                                chat.chatId === selected.chatId;
                            const item = { ...character, ...chat };
                            return (
                                <li key={chat.chatId}>
                                    <button
                                        aria-current={current || undefined}
                                        aria-label={
                                            chats.length === 1
                                                ? 'Chat with ' + character.name
                                                : character.name + ' · Chat ' + chat.chatNumber
                                        }
                                        className={'m-convo ' + (current ? 'is-active' : '')}
                                        style={{ paddingInlineStart: 10 + Math.min(4, depth) * 14 }}
                                        onClick={() => {
                                            controller.openChat(character.id, chat.chatId);
                                            onOpen();
                                        }}
                                    >
                                        {!depth && (
                                            <Portrait
                                                character={character}
                                                galleryImages={controller.thumbnailImages}
                                                size={38}
                                            />
                                        )}
                                        {depth > 0 && <span aria-hidden="true">└</span>}
                                        <span className="m-convo__body">
                                            <span className="m-convo__top">
                                                <strong>{'Chat ' + chat.chatNumber}</strong>
                                                <time>
                                                    {formatConversationTime(lastActivity(item))}
                                                </time>
                                            </span>
                                            {chat.parentChatId && (
                                                <small>
                                                    From chat{' '}
                                                    {byId.get(chat.parentChatId)?.chatNumber} ·
                                                    message #{chat.forkNumber}
                                                </small>
                                            )}
                                            <span className="m-convo__last">{preview(item)}</span>
                                        </span>
                                    </button>
                                    {children.has(chat.chatId) && (
                                        <ul>{renderTree(chat.chatId, depth + 1)}</ul>
                                    )}
                                </li>
                            );
                        });
                    }
                    return (
                        <section className="m-chat-tree" key={character.id}>
                            <header>
                                <strong>{character.name}</strong>
                                <button
                                    aria-label={'New chat with ' + character.name}
                                    onClick={() => {
                                        controller.openChat(character.id);
                                        onOpen();
                                    }}
                                >
                                    <Plus size={14} /> New chat
                                </button>
                            </header>
                            <ul>{renderTree('', 0)}</ul>
                        </section>
                    );
                })}
                {characters.length === 0 && (
                    <p className="m-convos__empty">No chats match “{query}”.</p>
                )}
            </div>
        </section>
    );
}
