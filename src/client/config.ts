// @ts-nocheck
import { DEFAULT_CHARACTER_SYSTEM_PROMPT } from './static-prompts.js';

// Default character configuration
export const defaultCharacter = {
    id: 'default',
    name: 'Default Character',
    avatar: '🤖',
    systemPrompt: DEFAULT_CHARACTER_SYSTEM_PROMPT,
    isDefault: true,
    messages: [],
    contextMessageCount: 200,
    memorySnapshots: [],
    openrouterSessionId: null
};

// Default settings
export const defaultSettings = {
    textProvider: 'openrouter',
    grokModel: '',
    openrouterKey: '',
    openrouterModel: 'anthropic/claude-3.5-sonnet',
    favoriteOpenRouterModels: [],
    openrouterReasoningEnabled: false,
    openrouterReasoningEffort: 'medium',
    openrouterTtsModel: 'x-ai/grok-voice-tts-1.0',
    ttsVoiceId: 'ara',
    imagePromptModel: '',
    imagePromptProvider: '',
    comfyUrl: 'http://localhost:8188',
    comfyModel: '',
    // Experimental: reply images from the bundled MOSS ComfyUI workflow instead of presets.
    comfyMossWorkflow: true,
    imageProvider: 'comfy',
    protectedImagePromptLanguage: 'none',
    enableImageGeneration: true,
    contextMessageCount: 200,
    messageInputHeight: 192,
    imgWidth: 832,
    imgHeight: 1216,
    steps: 25,
    cfgScale: 7,
    sampler: 'euler_ancestral',
    scheduler: 'karras',
    systemPrompt: defaultCharacter.systemPrompt
};

export const defaultGeneratorPrefs = {
    mode: 'image_generate',
    provider: 'comfy',
    helperProvider: 'off',
    prompt: '',
    negativePrompt: '',
    batchCount: 1,
    aspectRatio: 'auto',
    imageResolution: '1k',
    editResolution: '1k',
    videoDuration: 4,
    videoAspectRatio: '16:9',
    videoResolution: '480p',
    promptPresets: [],
    selectedPresetId: 'manual-default',
    defaultChatPresetId: 'chat-default',
    presets: [
        {
            id: 'chat-default',
            name: 'Default chat',
            mediaType: 'image',
            provider: 'comfy',
            providerModel: '',
            loras: [],
            width: 832,
            height: 1216,
            steps: 25,
            cfgScale: 7,
            sampler: 'euler_ancestral',
            scheduler: 'karras',
            seedMode: 'random',
            baseSeed: 1,
            executionBackend: 'local'
        },
        {
            id: 'manual-default',
            name: 'Default generator',
            mediaType: 'image',
            provider: 'comfy',
            providerModel: '',
            loras: [],
            width: 832,
            height: 1216,
            steps: 25,
            cfgScale: 7,
            sampler: 'euler_ancestral',
            scheduler: 'karras',
            seedMode: 'random',
            baseSeed: 1,
            executionBackend: 'local'
        }
    ]
};
