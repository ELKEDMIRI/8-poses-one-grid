import { google } from '@ai-sdk/google'
import { generateText } from 'ai'
import { NextRequest } from 'next/server'

export const maxDuration = 300

const POSES = [
  {
    id: 'front',
    name: 'Front View',
    label: '01 — FRONT',
    prompt:
      'standing directly facing the camera, feet hip-width apart, arms relaxed at sides or one hand lightly on hip, confident direct eye contact with camera, natural composed expression, full body fashion shot',
  },
  {
    id: 'three-quarter',
    name: '3/4 Angle',
    label: '02 — ¾ ANGLE',
    prompt:
      'turned approximately 45 degrees to the right showing a three-quarter angle to camera, one shoulder slightly forward toward the lens, weight shifted onto one leg, natural relaxed smile, chin slightly lifted, full body fashion editorial shot',
  },
  {
    id: 'profile',
    name: 'Side Profile',
    label: '03 — PROFILE',
    prompt:
      'standing in clean side profile (90 degrees from camera), posture upright and elegant, chin slightly up, arms naturally at sides, full body profile shot with clear silhouette',
  },
  {
    id: 'back',
    name: 'Back View',
    label: '04 — BACK',
    prompt:
      'standing with back to camera, glancing over one shoulder toward the lens with a natural confident expression, one hand resting on hip, full body rear fashion shot showing outfit details from behind',
  },
  {
    id: 'walking',
    name: 'Walking Pose',
    label: '05 — WALKING',
    prompt:
      'dynamic walking pose mid-stride, natural movement with arms in motion, slight three-quarter angle, looking ahead with a confident focused expression, full body dynamic fashion editorial shot',
  },
  {
    id: 'seated',
    name: 'Seated Pose',
    label: '06 — SEATED',
    prompt:
      'seated on a chair or stool, back straight, hands resting on knees or lap, legs crossed elegantly, composed and confident expression looking at the camera, full body seated fashion editorial shot',
  },
  {
    id: 'forty-five',
    name: 'Close 45°',
    label: '07 — CLOSE 45°',
    prompt:
      'upper body portrait at a 45 degree angle, head slightly turned toward camera, natural confident expression with direct gaze, shallow depth of field, clean editorial portrait framing from chest up',
  },
  {
    id: 'reclining',
    name: 'Reclining Pose',
    label: '08 — RECLINING',
    prompt:
      'reclining on a sofa or chaise lounge, propped up on one elbow, legs extended naturally, composed relaxed expression looking toward camera, three-quarter or full body fashion lifestyle shot',
  },
]

function buildPrompt(poseDescription: string): string {
  return `You are a professional fashion photographer AI. Generate a premium fashion editorial photograph of the EXACT same person shown in the reference image, in a new pose.

IMPORTANT: Preserve identity with maximum consistency.
- Keep the same face, facial features, bone structure, skin tone, eye color, complexion, and expression style
- Keep the same hair color, hair length, hair texture, and hairstyle
- Keep the same body proportions and overall build
- Keep the same outfit/clothing visible in the reference image
- Do not change age, ethnicity, or identity
- Do not add accessories, tattoos, piercings, or extra details not present in the reference image

NEW POSE:
The person should be: ${poseDescription}

STYLE:
- Premium fashion editorial photography
- High-end commercial campaign aesthetic
- Natural, confident, composed, elegant
- Realistic, polished, and modern
- Clean composition with strong visual balance

SETTING:
- Environment: clean minimal studio backdrop, elegant neutral interior, or bright airy space
- Lighting: professional fashion photography lighting, soft directional light, gentle shadows, flattering skin tones
- Atmosphere: luxury editorial, refined, professional, magazine-quality

TECHNICAL REQUIREMENTS:
- Realistic skin texture, natural details, no over-smoothing
- Sharp focus on the subject, subtle depth of field in the background
- Full body, mid-shot, or portrait framing depending on the pose
- Correct anatomy, realistic hands, natural posture
- High-resolution, crisp, clean, consistent image quality
- Cinematic editorial composition with premium visual finish

QUALITY TARGET:
The final image should look like a real fashion campaign photo, not AI-generated.`
}

export async function POST(req: NextRequest) {
  const { imageBase64, mimeType, startIndex = 0, count = POSES.length } = await req.json()

  if (!imageBase64 || !mimeType) {
    return new Response(JSON.stringify({ error: 'Missing image data' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const encoder = new TextEncoder()
  const endIndex = Math.min(startIndex + count, POSES.length)
  const batch = POSES.slice(startIndex, endIndex)

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: object) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
        } catch {
          // stream may be closed
        }
      }

      for (let bi = 0; bi < batch.length; bi++) {
        const i = startIndex + bi
        const pose = batch[bi]

        send({
          type: 'progress',
          current: i + 1,
          total: POSES.length,
          poseName: pose.name,
          index: i,
        })

        try {
          const result = await generateText({
            model: google('gemini-3-pro-image-preview'),
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'image',
                    // Pass raw base64 string with explicit mimeType
                    image: imageBase64,
                    mimeType: mimeType as 'image/jpeg' | 'image/png' | 'image/webp',
                  },
                  {
                    type: 'text',
                    text: buildPrompt(pose.prompt),
                  },
                ],
              },
            ],
            providerOptions: {
              google: {
                responseModalities: ['TEXT', 'IMAGE'],
              },
            },
          })

          const file = result.files?.[0]

          if (!file?.base64) {
            // Model responded with text but no image — log the text
            const textContent = result.text || 'No image returned and no explanation'
            console.error(`[${pose.name}] No image in response. Model said: ${textContent}`)
            throw new Error(textContent.slice(0, 200))
          }

          send({
            type: 'image',
            index: i,
            id: pose.id,
            name: pose.name,
            label: pose.label,
            base64: file.base64,
            mediaType: file.mimeType ?? 'image/png',
          })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          console.error(`[Pose ${i + 1}/${POSES.length} — ${pose.name}] FAILED:`, msg)
          send({
            type: 'error',
            index: i,
            id: pose.id,
            name: pose.name,
            label: pose.label,
            message: msg.slice(0, 300),
          })
        }

        // Respect rate limits: ~4-6 RPM for Pro model — 12s gap to stay safely under
        if (bi < batch.length - 1) {
          await new Promise((r) => setTimeout(r, 12000))
        }
      }

      send({ type: 'complete', nextIndex: endIndex })
      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}
