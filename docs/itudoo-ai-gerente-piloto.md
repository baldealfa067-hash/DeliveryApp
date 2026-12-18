> Historical read-only release. See [current Ak House pilot status](assistente/ESTADO.md) for the active flows, voice deadline and quota settings.

# iTudoo AI: Ak House read-only pilot
The owner-only panel and Edge Function require both the existing owner authentication and a matching active owner/business pair in the private pilot table. The pilot shares neither access settings nor quota with the old report/WhatsApp assistant. A daily limit of eight provider requests per enrolled establishment applies, in addition to the API key’s own limits. A live session in the panel ends after two minutes.

The server requires ITUDOO_OPENAI_API_KEY. The default models are gpt-5.4-mini, gpt-4o-mini-transcribe and gpt-realtime-2.1-mini. Remove the API secret or disable the pilot owner row to stop new calls. Set ITUDOO_OPENAI_REALTIME_MODEL=off to pause live voice alone. Never use a VITE_ variable for this key.

Receipt photos and notes go to OpenAI only on send; live calls send audio and a small snapshot of the day’s aggregate sales and cash numbers. The PDF is generated without sending numbers to the provider. The receipt path only previews, issues no confirmation token, and rejects all writes server-side. No purchase, expense, debt or stock mutation function is installed by this release.

The two subsequent stock tools only affect the private catalogue: increase an existing tracked product's quantity or rename an existing inventory product. No new item, purchase, expense, debt or public menu rename is created. A menu-linked stock quantity uses the same stock and cost rules as the manual adjustment. The provider can only ask for a preview; the authenticated owner must separately confirm. Each confirmation is bound to the owner, product and snapshot, expires in 15 minutes and is idempotent.
