import mossWorkflow from './workflows/moss-image-base-dmd-8step.json';

// Experimental: reply images from the MOSS-Image-Base DMD 8-step ComfyUI workflow. The workflow
// runs exactly as saved; only the prompt text changes, and the seed is new on every run because
// the saved sampler is set to randomize it.

export const COMFY_MOSS_MODEL = 'pornmasterMoss_v1.safetensors';

interface WorkflowNode {
    id: number;
    type: string;
    title?: string;
    mode?: number;
    inputs?: Array<{ name: string; link: number | null }>;
    widgets_values_named?: Record<string, unknown>;
}

interface UiWorkflow {
    nodes: WorkflowNode[];
    links: Array<[number, number, number, number, number, string]>;
}

type ApiPrompt = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

// UI-only widget values that are not inputs of the node itself.
const UI_ONLY_WIDGETS = new Set(['control_after_generate']);

/** Converts a workflow saved from the ComfyUI editor into the format its /prompt API accepts. */
export function workflowToApiPrompt(workflow: UiWorkflow): ApiPrompt {
    const links = new Map(workflow.links.map(([id, from, slot]) => [id, [String(from), slot]]));
    const prompt: ApiPrompt = {};
    for (const node of workflow.nodes) {
        // Notes have no backend node, and mode 0 is the only mode that runs (2 muted, 4 bypassed).
        if (node.type === 'Note' || node.type === 'MarkdownNote' || (node.mode ?? 0) !== 0) {
            continue;
        }
        const inputs: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(node.widgets_values_named || {})) {
            if (!UI_ONLY_WIDGETS.has(name)) inputs[name] = value;
        }
        for (const input of node.inputs || []) {
            if (input.link != null && links.has(input.link)) {
                inputs[input.name] = links.get(input.link);
            }
        }
        prompt[String(node.id)] = { class_type: node.type, inputs };
    }
    return prompt;
}

function randomSeed() {
    return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
}

/** The MOSS workflow as an API prompt with this text as its prompt. */
export function buildComfyMossPrompt(text: string, seed = randomSeed()) {
    const workflow = mossWorkflow as unknown as UiWorkflow;
    const prompt = workflowToApiPrompt(workflow);
    const promptNode =
        workflow.nodes.find((node) => node.type === 'CLIPTextEncode' && node.title === 'Prompt') ||
        workflow.nodes.find((node) => node.type === 'CLIPTextEncode');
    prompt[String(promptNode.id)].inputs.text = text;
    for (const node of Object.values(prompt)) {
        if (node.class_type === 'KSampler') node.inputs.seed = seed;
    }
    const latent = Object.values(prompt).find((node) => /LatentImage$/.test(node.class_type));
    return {
        prompt,
        seed,
        width: Number(latent?.inputs.width) || undefined,
        height: Number(latent?.inputs.height) || undefined
    };
}
