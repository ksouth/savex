# iPhone Shortcut: Save X Post

Create a Shortcut named **Save X Post**.

## Shortcut settings

Open the Shortcut details:

- Turn on **Show in Share Sheet**
- Accepted input: **URLs**

## Actions

1. **Get URLs from Shortcut Input**
2. **Get Contents of URL**
   - URL:
     `YOUR_WORKER_URL/?url=[URL]`
   - Method: GET
3. **Share**
   - Share the result from **Get Contents of URL**

That is the entire first version.

When using X:

**Share post → Share via... → Save X Post**

The Shortcut asks the Worker for the post text, then opens the standard iOS share sheet with actual selectable/shareable text. From there you can choose Notes, Notion, Copy, Files, Mail, etc.

## Optional: copy automatically

Replace the final **Share** action with **Copy to Clipboard** if you want a one-tap copy workflow.

## Optional: structured archive

Change the Worker URL to:

`YOUR_WORKER_URL/?url=[URL]&format=json`

Later we can use that JSON to make dedicated Notes/Notion/archive actions.
