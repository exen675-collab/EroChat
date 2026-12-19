import type { Express } from 'express';
import { requireApiAuth } from '../middleware/auth';
import { requestGrokChat } from '../../grok-provider';

export function registerProviderRoutes(app: Express) {
    // All signed-in users share the server owner’s local Grok subscription.
    app.post('/api/experimental/grok/chat', requireApiAuth, async (req, res) => {
        const abort = new AbortController();
        const onClose = () => {
            if (!res.writableEnded) abort.abort();
        };
        res.on('close', onClose);
        try {
            const content = await requestGrokChat(req.body, abort.signal);
            if (!res.destroyed)
                res.json({ choices: [{ message: { role: 'assistant', content } }] });
        } catch (error) {
            if (!res.destroyed)
                res.status(error.status || 502).json({
                    error: error.message || 'Grok request failed.'
                });
        } finally {
            res.off('close', onClose);
        }
    });
}
