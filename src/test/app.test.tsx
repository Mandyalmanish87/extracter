import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../App';

describe('EXTRACTER App UI', () => {
  it('renders the Dashboard with New Extraction and QA Suite controls', () => {
    render(<App />);
    expect(screen.getAllByText('EXTRACTER').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /new extraction/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /load 12-dataset qa suite/i })).toBeInTheDocument();
  });
});
