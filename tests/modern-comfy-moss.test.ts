import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../src/client/config.ts';
import { generateComfyMoss } from '../src/client/modern/api.ts';
import { buildComfyMossPrompt } from '../src/client/modern/comfy-moss.ts';
import type { ModernSettings } from '../src/client/modern/types.ts';

const REPLY =
    '*She smiles.* Hello there.\n---IMAGE_PROMPT START---\nwoman smiling, cafe\n---IMAGE_PROMPT END---';

describe('experimental ComfyUI MOSS workflow', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('keeps the saved workflow and replaces only its prompt and seed', () => {
        const { prompt, width, height } = buildComfyMossPrompt(REPLY, 1234);

        expect(Object.keys(prompt).sort()).toEqual(
            ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'].sort()
        );
        expect(prompt[1]).toEqual({
            class_type: 'UNETLoader',
            inputs: { unet_name: 'pornmasterMoss_v1.safetensors', weight_dtype: 'default' }
        });
        expect(prompt[2].inputs).toEqual({
            lora_name: 'moss_image_base_8step_dmd_lora.safetensors',
            strength_model: 1,
            model: ['1', 0]
        });
        expect(prompt[4].inputs).toMatchObject({
            clip_name: 'qwen3.5_9b_int8_convrot.safetensors',
            type: 'moss_image'
        });
        expect(prompt[5].inputs).toEqual({ text: REPLY, clip: ['4', 0] });
        expect(prompt[8].inputs).toEqual({
            seed: 1234,
            steps: 8,
            cfg: 1,
            sampler_name: 'euler',
            scheduler: 'sgm_uniform',
            denoise: 1,
            model: ['3', 0],
            positive: ['5', 0],
            negative: ['6', 0],
            latent_image: ['7', 0]
        });
        expect(prompt[10].inputs).toEqual({ samples: ['8', 0], vae: ['9', 0] });
        expect([width, height]).toEqual([1024, 1024]);
    });

    it('queues the workflow on the configured ComfyUI and returns its image', async () => {
        vi.useFakeTimers();
        const fetchMock = vi.fn<typeof fetch>(async (input) => {
            const url = String(input);
            if (url.endsWith('/prompt')) return new Response(JSON.stringify({ prompt_id: 'p1' }));
            return new Response(
                JSON.stringify({ p1: { outputs: { 11: { images: [{ filename: 'moss.png' }] } } } })
            );
        });
        vi.stubGlobal('fetch', fetchMock);
        const running = generateComfyMoss(
            { ...defaultSettings, comfyUrl: 'http://comfy.test/' } as ModernSettings,
            REPLY
        );
        await vi.advanceTimersByTimeAsync(1000);
        const [image] = await running;

        expect(image.url).toBe('http://comfy.test/view?filename=moss.png&subfolder=&type=output');
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('http://comfy.test/prompt');
        expect(JSON.parse(String(init?.body)).prompt[5].inputs.text).toBe(REPLY);
    });

    it('reports the ComfyUI execution error', async () => {
        vi.useFakeTimers();
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>(async (input) => {
                if (String(input).endsWith('/prompt')) {
                    return new Response(JSON.stringify({ prompt_id: 'p1' }));
                }
                return new Response(
                    JSON.stringify({
                        p1: {
                            outputs: {},
                            status: {
                                status_str: 'error',
                                messages: [
                                    ['execution_error', { exception_message: 'Model not found\n' }]
                                ]
                            }
                        }
                    })
                );
            })
        );
        const running = generateComfyMoss(defaultSettings as ModernSettings, REPLY);
        const failed = expect(running).rejects.toThrow(
            'ComfyUI generation failed: Model not found'
        );
        await vi.advanceTimersByTimeAsync(1000);
        await failed;
    });
});
