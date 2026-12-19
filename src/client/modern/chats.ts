import type { Chat, ModernCharacter, ModernMessage } from './types.js';

// Keep the selected chat in the original fields so existing backups load without copying history.
export function activeChat(character: ModernCharacter): Chat {
    const {
        messages,
        memorySnapshots,
        openrouterSessionId,
        parentChatId,
        forkMessageId,
        forkNumber
    } = character;
    return {
        chatId: character.chatId || character.id,
        chatNumber: character.chatNumber || 1,
        messages,
        memorySnapshots,
        openrouterSessionId,
        parentChatId,
        forkMessageId,
        forkNumber
    };
}

export function allChats(character: ModernCharacter) {
    return [activeChat(character), ...(character.otherChats || [])].sort(
        (a, b) => a.chatNumber - b.chatNumber
    );
}

export function switchChat(character: ModernCharacter, next: Chat): ModernCharacter {
    return {
        ...character,
        ...next,
        parentChatId: next.parentChatId,
        forkMessageId: next.forkMessageId,
        forkNumber: next.forkNumber,
        openrouterSessionId: next.openrouterSessionId,
        memorySnapshots: next.memorySnapshots || [],
        otherChats: allChats(character).filter((chat) => chat.chatId !== next.chatId)
    };
}

export function createChat(character: ModernCharacter, chatId: string, from?: string) {
    const parent = activeChat(character);
    const index = parent.messages.findIndex((message) => message.id === from);
    if (from && index < 0) return character;
    const prefix = parent.messages.slice(0, index + 1);
    const included = new Set(prefix.map((message) => message.id));
    // A snapshot spanning the fork would reveal events that haven't happened here.
    const memorySnapshots = (parent.memorySnapshots || []).filter(
        (snapshot) =>
            snapshot.messageIds?.length && snapshot.messageIds.every((id) => included.has(id))
    );
    const retained = new Set(memorySnapshots.map((snapshot) => snapshot.id));
    const messages = prefix.map((message) => {
        const copy = { ...message };
        if (!retained.has(message.archivedMemorySnapshotId || '')) {
            delete copy.archivedFromModelContext;
            delete copy.archivedMemorySnapshotId;
        }
        if (['queued', 'starting', 'loading', 'generating'].includes(copy.mediaStatus || '')) {
            copy.mediaStatus = null;
            copy.mediaJobId = null;
        }
        return copy;
    });
    return switchChat(character, {
        chatId,
        chatNumber: allChats(character).at(-1)!.chatNumber + 1,
        parentChatId: from ? parent.chatId : undefined,
        forkMessageId: from,
        forkNumber: from ? index + 1 : undefined,
        messages,
        memorySnapshots,
        openrouterSessionId: null
    });
}

export function changeChatMessages(
    character: ModernCharacter,
    chatId: string,
    change: (messages: ModernMessage[]) => ModernMessage[]
): ModernCharacter {
    if ((character.chatId || character.id) === chatId)
        return { ...character, messages: change(character.messages) };
    return {
        ...character,
        otherChats: character.otherChats?.map((chat) =>
            chat.chatId === chatId ? { ...chat, messages: change(chat.messages) } : chat
        )
    };
}
