import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LocatQuickTour, openLocatTour } from './LocatQuickTour';

afterEach(() => {
 cleanup();
 vi.useRealTimers();
});

it('does not automatically cover the interface with the welcome tour', () => {
 vi.useFakeTimers();
 render(<LocatQuickTour />);
 vi.advanceTimersByTime(2000);
 expect(screen.queryByText('Welcome to Locat')).not.toBeInTheDocument();
});

it('opens on explicit request and can be dismissed', async () => {
 render(<LocatQuickTour />);
 openLocatTour();
 expect(await screen.findByText('Your Private Home Sphere')).toBeInTheDocument();
 screen.getByRole('button', { name: 'Skip' }).click();
 expect(screen.queryByText('Your Private Home Sphere')).not.toBeInTheDocument();
});
