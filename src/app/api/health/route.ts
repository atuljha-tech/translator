import { NextRequest, NextResponse } from 'next/server';
import { fetchAvailableGroqModels } from '@/lib/groq/groq-client';
import {
  GROQ_STT_MODELS,
  RECOMMENDED_TRANSLATION_MODELS,
  getDefaultSttModel,
  getDefaultTranslationModel,
  isGroqConfigured,
} from '@/lib/groq/groq-config';
import { CORS_HEADERS, corsPreflightResponse } from '@/lib/utils/cors';

export function OPTIONS(): NextResponse {
  return corsPreflightResponse();
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const checkModels = request.nextUrl.searchParams.get('models') === '1';
  const groqConfigured = isGroqConfigured();

  let availableModels: string[] = [];
  if (groqConfigured && checkModels) {
    availableModels = await fetchAvailableGroqModels();
  }

  return NextResponse.json(
    {
      status: 'ok',
      service: 'Translator',
      groqConfigured,
      stt: {
        available: groqConfigured,
        defaultModel: getDefaultSttModel(),
        supportedModels: [...GROQ_STT_MODELS],
      },
      translation: {
        available: groqConfigured,
        defaultModel: getDefaultTranslationModel(),
        recommendedModels: [...RECOMMENDED_TRANSLATION_MODELS],
        accountModels: availableModels,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        ...CORS_HEADERS,
      },
    },
  );
}
