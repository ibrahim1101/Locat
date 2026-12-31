import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LocatQuickTour, openLocatTour } from './LocatQuickTour';

afterEach(() => {
 cleanup();
 vi.useRealTimers();
});

it('does not automatically cover the interface with the welcome tour', () => {
 vi.useFakeTimers();
 render(<LocatQuickTour />);
 act(() => vi.advanceTimersByTime(2000));
 expect(screen.queryByText('Welcome to Locat')).not.toBeInTheDocument();
});

it('opens on explicit request and can be dismissed', () => {
 render(<LocatQuickTour />);
 act(() => openLocatTour());
 expect(screen.getByText('Your Private Home Sphere')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
 expect(screen.queryByText('Your Private Home Sphere')).not.toBeInTheDocument();
});
