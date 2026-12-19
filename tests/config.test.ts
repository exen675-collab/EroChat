// @ts-nocheck
import { describe, expect, it } from 'vitest';

import { defaultCharacter, defaultGeneratorPrefs, defaultSettings } from '../src/client/config.ts';

describe('default config', () => {
    it('keeps the main app defaults stable', () => {
        expect(defaultSettings.textProvider).toBe('openrouter');
        expect(defaultSettings.imageProvider).toBe('comfy');
        expect(defaultSettings.protectedImagePromptLanguage).toBe('none');
        expect(defaultSettings.enableImageGeneration).toBe(true);
        expect(defaultSettings.contextMessageCount).toBe(200);
        expect(defaultSettings.messageInputHeight).toBe(192);
        expect(defaultSettings.openrouterReasoningEnabled).toBe(false);
        expect(defaultSettings.openrouterReasoningEffort).toBe('medium');
        expect(defaultSettings.openrouterTtsModel).toBe('x-ai/grok-voice-tts-1.0');
    });

    it('keeps generator defaults stable', () => {
        expect(defaultGeneratorPrefs.mode).toBe('image_generate');
        expect(defaultGeneratorPrefs.provider).toBe('comfy');
        expect(defaultGeneratorPrefs.batchCount).toBe(1);
        expect(defaultGeneratorPrefs.promptPresets).toEqual([]);
        expect(defaultGeneratorPrefs.defaultChatPresetId).toBe('chat-default');
        expect(defaultGeneratorPrefs.presets).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    id: 'chat-default',
                    mediaType: 'image',
                    executionBackend: 'local'
                })
            ])
        );
    });

    it('provides a default character with message history initialized', () => {
        expect(defaultCharacter.id).toBe('default');
        expect(defaultCharacter.isDefault).toBe(true);
        expect(defaultCharacter.messages).toEqual([]);
    });
});
