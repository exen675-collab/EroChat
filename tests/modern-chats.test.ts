import { describe, it, expect } from 'vitest';
import {
    activeChat,
    allChats,
    createChat,
    changeChatMessages,
    switchChat
} from '../src/client/modern/chats.js';
import {
    createModernDefaultState,
    parseModernBackup,
    serializeModernState
} from '../src/client/modern/storage.js';
import { sceneMessages } from '../src/client/modern/image-prompt.js';
import { buildChatApiMessages } from '../src/client/chat-request.js';

describe('chat history', () => {
    it('retains nested forks across a backup and routes late updates to the correct copy', () => {
        const state = createModernDefaultState();
        const root = state.characters[0];
        root.messages = [{ id: 'a', role: 'assistant', content: 'Hello', imageUrl: 'first.png' }];
        root.openrouterSessionId = 'root-session';
        const branch = createChat(root, 'branch', 'a');
        const nested = createChat(branch, 'nested', 'a');
        state.characters = [
            changeChatMessages(nested, 'branch', (messages) =>
                messages.map((item) => ({ ...item, imageUrl: 'second.png' }))
            )
        ];
        const restored = parseModernBackup(serializeModernState(state)).characters[0];
        const chats = allChats(restored);
        expect(chats.map((chat) => chat.messages[0].imageUrl)).toEqual([
            'first.png',
            'second.png',
            'first.png'
        ]);
        expect(activeChat(restored)).toMatchObject({
            parentChatId: 'branch',
            forkNumber: 1,
            openrouterSessionId: null
        });
        expect(switchChat(restored, chats[0]).openrouterSessionId).toBe('root-session');
        expect(createChat(restored, 'empty').messages).toEqual([]);
    });
    it('does not disclose later events through memory in an earlier fork', () => {
        const root = createModernDefaultState().characters[0];
        root.messages = ['a', 'b'].map((id) => ({
            id,
            role: 'assistant',
            content: id,
            archivedFromModelContext: true,
            archivedMemorySnapshotId: 'm'
        }));
        root.memorySnapshots = [
            { id: 'm', messageIds: ['a', 'b'], finalText: 'future', createdAt: 'now' }
        ];
        const early = createChat(root, 'early', 'a');
        expect(early.memorySnapshots).toEqual([]);
        expect(early.messages[0].archivedFromModelContext).toBeFalsy();
        expect(createChat(root, 'late', 'b').memorySnapshots).toEqual(root.memorySnapshots);
    });
    it('limits the text request including the draft and removes obsolete prompts from the scene', () => {
        const historyMessages = Array.from({ length: 220 }, (_, i) => ({
            role: 'assistant' as const,
            content: 'Line ' + i + '<image_prompt>old</image_prompt>'
        }));
        const request = buildChatApiMessages({
            systemPrompt: 'test',
            historyMessages,
            draftMessage: 'next'
        } as never);
        expect(request).toHaveLength(201);
        expect(request[1].content).toBe('Line 21');
        const scene = JSON.parse(
            sceneMessages(createModernDefaultState().characters[0], historyMessages)[1].content
        );
        expect(scene.scene.map((item: { content: string }) => item.content)).toEqual([
            'Line 217',
            'Line 218',
            'Line 219'
        ]);
    });
});
