import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BodyDiagramSelector } from './BodyDiagramSelector';

describe('BodyDiagramSelector', () => {
  it('renders female organs by default and emits payload when selecting an organ', () => {
    const onSelect = vi.fn();
    render(<BodyDiagramSelector onSelect={onSelect} />);

    fireEvent.click(screen.getByTestId('body-hotspot-uterus'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].partId).toBe('uterus');
    expect(onSelect.mock.calls[0][0].dept).toBe('妇科');
  });

  it('switches to child profile and updates layer parts', () => {
    render(<BodyDiagramSelector />);
    fireEvent.click(screen.getByRole('button', { name: '儿童' }));
    expect(screen.queryByTestId('body-hotspot-uterus')).toBeNull();
    expect(screen.getByTestId('body-hotspot-heart')).toBeTruthy();
  });

  it('filters callouts and glows to the active body layer', () => {
    render(
      <BodyDiagramSelector
        layer="back"
        lesionGlows={[
          { id: 'glow-lungs', targetId: 'lungs', cx: 356, cy: 422, rx: 46, ry: 52, tone: 'lesion' },
          { id: 'glow-lower-back', targetId: 'lower_back', cx: 424, cy: 610, rx: 46, ry: 52, tone: 'lesion' },
        ]}
        callouts={[
          { id: 'callout-lungs', targetId: 'lungs', tone: 'lesion', anchorX: 356, anchorY: 422, side: 'right', title: '肺部' },
          { id: 'callout-lower-back', targetId: 'lower_back', tone: 'lesion', anchorX: 424, anchorY: 610, side: 'right', title: '腰部' },
        ]}
      />
    );
    expect(screen.queryByTestId('body-callout-callout-lungs')).toBeNull();
    expect(screen.getByTestId('body-callout-callout-lower-back')).toBeInTheDocument();
  });
});
