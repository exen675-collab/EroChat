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
    contextMessageCount: 20,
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
    swarmUrl: 'http://localhost:7801',
    swarmModel: '',
    comfyUrl: 'http://localhost:8188',
    comfyModel: '',
    // Experimental: reply images from the bundled MOSS ComfyUI workflow instead of presets.
    comfyMossWorkflow: false,
    nanogptUrl: 'https://nano-gpt.com',
    nanogptKey: '',
    nanogptModel: '',
    nanogptQuality: 'medium',
    openrouterImageModel: '',
    imageProvider: 'swarm',
    protectedImagePromptLanguage: 'pl',
    enableImageGeneration: true,
    contextMessageCount: 20,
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
    provider: 'swarm',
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
    swarmWidth: 832,
    swarmHeight: 1216,
    swarmSteps: 25,
    swarmCfgScale: 7,
    swarmSampler: 'euler_ancestral',
    swarmScheduler: 'karras',
    swarmSeedMode: 'random',
    swarmBaseSeed: 1,
    promptPresets: [],
    selectedPresetId: 'manual-default',
    defaultChatPresetId: 'chat-default',
    presets: [
        {
            id: 'chat-default',
            name: 'Default chat',
            mediaType: 'image',
            provider: 'swarm',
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
            provider: 'swarm',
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
