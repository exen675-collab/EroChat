import {
    createGeneratorJob,
    generateComfyMoss,
    generateImages,
    saveGeneratedJobAssets,
    updateGeneratorJob
} from './api.js';
import { buildComfyMossPrompt, COMFY_MOSS_MODEL } from './comfy-moss.js';
import { modelForProvider, presetRequest } from './media-presets.js';
import type {
    GeneratorAsset,
    GeneratorJob,
    MediaGenerationPreset,
    MediaJobSource,
    ModernSettings
} from './types.js';

export interface RunMediaGenerationInput {
    settings: ModernSettings;
    preset: MediaGenerationPreset;
    prompt: string;
    negativePrompt?: string;
    source: MediaJobSource;
    characterId?: string;
    messageId?: string;
    batchCount?: number;
    onJobChange?: (job: GeneratorJob) => void;
}

export interface RunMediaGenerationResult {
    job: GeneratorJob;
    assets: GeneratorAsset[];
}

export async function runMediaGeneration(
    input: RunMediaGenerationInput
): Promise<RunMediaGenerationResult> {
    const request = presetRequest(input.preset, input.batchCount || 1);
    const providerModel = modelForProvider(input.settings, input.preset);
    return runJob(
        input,
        {
            mode: input.preset.mediaType === 'video' ? 'video_generate' : 'image_generate',
            mediaType: input.preset.mediaType,
            provider: input.preset.provider,
            negativePrompt: input.negativePrompt,
            providerModel,
            presetId: input.preset.id,
            executionBackend: input.preset.executionBackend,
            requestJson: request
        },
        () => {
            const settings = {
                ...input.settings,
                imageProvider: input.preset.provider
            } as ModernSettings;
            return generateImages(settings, {
                prompt: input.prompt,
                negativePrompt: input.negativePrompt,
                model: providerModel,
                ...request
            });
        },
        () => {
            if (input.preset.executionBackend === 'runpod') {
                throw new Error('RunPod execution is not configured yet.');
            }
            if (input.preset.mediaType === 'video') {
                throw new Error('Video generation is not configured for this provider yet.');
            }
        }
    );
}

export type RunComfyMossGenerationInput = Omit<
    RunMediaGenerationInput,
    'preset' | 'negativePrompt' | 'batchCount'
>;

/** Experimental: one image from the bundled MOSS ComfyUI workflow, ignoring presets. */
export async function runComfyMossGeneration(
    input: RunComfyMossGenerationInput
): Promise<RunMediaGenerationResult> {
    const { width, height } = buildComfyMossPrompt(input.prompt);
    const request = { batchCount: 1, width, height, workflow: 'moss-image-base-dmd-8step' };
    return runJob(
        input,
        {
            mode: 'image_generate',
            mediaType: 'image',
            provider: 'comfy',
            providerModel: COMFY_MOSS_MODEL,
            executionBackend: 'local',
            requestJson: request
        },
        () => generateComfyMoss(input.settings, input.prompt)
    );
}

async function runJob(
    input: Pick<
        RunMediaGenerationInput,
        'prompt' | 'source' | 'characterId' | 'messageId' | 'onJobChange'
    >,
    jobFields: Record<string, unknown> & {
        mediaType: 'image' | 'video';
        requestJson: Record<string, unknown>;
    },
    generate: () => Promise<Array<{ url: string; seed?: number }>>,
    // Rejects a request this provider cannot run before it is marked as generating.
    check?: () => void
): Promise<RunMediaGenerationResult> {
    const [createdJob] = await createGeneratorJob({
        batchId: crypto.randomUUID(),
        source: input.source,
        prompt: input.prompt,
        characterId: input.characterId,
        messageId: input.messageId,
        sourceAssetIds: [],
        ...jobFields
    });

    if (!createdJob) throw new Error('The media job could not be created.');
    let job = createdJob;
    input.onJobChange?.(job);

    const transition = async (status: GeneratorJob['status']) => {
        const result = await updateGeneratorJob(job.id, { status });
        job = result.job || { ...job, status };
        input.onJobChange?.(job);
    };

    try {
        await transition('starting');
        await transition('loading');
        check?.();

        await transition('generating');
        const results = await generate();
        const completed = await saveGeneratedJobAssets(job, results, jobFields.requestJson, {
            mediaType: jobFields.mediaType,
            source: input.source
        });
        job = completed.job || { ...job, status: 'completed' };
        input.onJobChange?.(job);
        return { job, assets: completed.assets || [] };
    } catch (error) {
        const message = (error as Error).message;
        try {
            const failed = await updateGeneratorJob(job.id, {
                status: 'failed',
                errorMessage: message,
                completedAt: new Date().toISOString()
            });
            job = failed.job || { ...job, status: 'failed', errorMessage: message };
            input.onJobChange?.(job);
        } catch {
            // Preserve the original provider error if status persistence also fails.
        }
        throw error;
    }
}
