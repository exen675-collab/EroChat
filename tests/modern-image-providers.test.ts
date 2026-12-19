import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchProviderModels, generateImages } from '../src/client/modern/api.ts';
import { createModernDefaultState, parseModernBackup } from '../src/client/modern/storage.ts';

describe('ComfyUI migration', () => {
    afterEach(() => vi.unstubAllGlobals());
    it('retains existing media and tuning while migrating retired presets', () => {
        const state = parseModernBackup(
            JSON.stringify({
                characters: [
                    { id: 'a', messages: [{ id: 'x', imageUrl: 'old.png', content: 'old' }] }
                ],
                settings: { imageProvider: 'swarm', comfyMossWorkflow: false },
                generatorPrefs: {
                    presets: [{ id: 'custom', provider: 'swarm', providerModel: 'old', steps: 30 }]
                }
            })
        );
        expect(state.characters[0].messages[0].imageUrl).toBe('old.png');
        expect(state.settings.comfyMossWorkflow).toBe(true);
        expect(state.generatorPrefs.presets[0]).toMatchObject({
            provider: 'comfy',
            providerModel: '',
            steps: 30
        });
    });
    it('rejects retired providers before sending a request', async () => {
        const request = vi.fn();
        vi.stubGlobal('fetch', request);
        const { settings } = createModernDefaultState();
        await expect(fetchProviderModels('swarm', settings)).rejects.toThrow('ComfyUI');
        await expect(
            generateImages({ ...settings, imageProvider: 'swarm' as never }, { prompt: 'scene' })
        ).rejects.toThrow('ComfyUI');
        expect(request).not.toHaveBeenCalled();
    });
});
