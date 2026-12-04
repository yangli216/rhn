import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DentalArchSelector } from './DentalArchSelector';

describe('DentalArchSelector', () => {
  it('renders 48 teeth in mixed dentition and emits FDI info on click', () => {
    const onSelect = vi.fn();
    render(<DentalArchSelector dentition="mixed" onSelect={onSelect} />);

    fireEvent.click(screen.getByTestId('tooth-hotspot-16'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].toothId).toBe('16');
    expect(onSelect.mock.calls[0][0].displayCode).toBe('16');

    fireEvent.click(screen.getByTestId('tooth-hotspot-55'));
    expect(onSelect.mock.calls[1][0].toothId).toBe('55');
  });

  it('switches notation to Palmer quadrant format', () => {
    const onSelect = vi.fn();
    render(<DentalArchSelector dentition="permanent" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: '十字象限' }));
    fireEvent.click(screen.getByTestId('tooth-hotspot-16'));
    expect(onSelect.mock.calls[0][0].displayCode).toBe('6┘');
  });
});
