import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SubtitleEntry } from '@/types/translation';
import { SubtitleItem } from '../SubtitleItem';

const sampleEntry: SubtitleEntry = {
  id: 'spk-1:1',
  meetingId: 'room-1',
  speakerId: 'spk-1',
  speakerName: 'Aarav',
  isLocal: false,
  sequence: 1,
  originalText: 'अरे यार, हमें इसे अलग तरीके से करना चाहिए।',
  translatedText: 'Honestly, we should do this differently.',
  sourceLanguage: 'hi',
  targetLanguage: 'en',
  status: 'final',
  isProvisional: false,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  timestamps: {},
};

describe('SubtitleItem', () => {
  it('renders Hindi original and English translation when showOriginal is true', () => {
    render(
      <SubtitleItem
        entry={sampleEntry}
        showOriginal
        fontSize="md"
        appearance="cards"
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText('Aarav')).toBeInTheDocument();
    expect(
      screen.getByText('अरे यार, हमें इसे अलग तरीके से करना चाहिए।'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Honestly, we should do this differently.'),
    ).toBeInTheDocument();
  });

  it('hides original transcript when showOriginal is false', () => {
    render(
      <SubtitleItem
        entry={sampleEntry}
        showOriginal={false}
        fontSize="lg"
        appearance="captions"
        onRetry={vi.fn()}
      />,
    );

    expect(
      screen.queryByText('अरे यार, हमें इसे अलग तरीके से करना चाहिए।'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Honestly, we should do this differently.'),
    ).toBeInTheDocument();
  });

  it('renders retry button on translation failure without crashing', () => {
    const onRetry = vi.fn();
    render(
      <SubtitleItem
        entry={{
          ...sampleEntry,
          status: 'error',
          translatedText: '',
          errorMessage: 'Groq rate limit exceeded',
        }}
        showOriginal
        fontSize="md"
        appearance="cards"
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText('Groq rate limit exceeded')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
