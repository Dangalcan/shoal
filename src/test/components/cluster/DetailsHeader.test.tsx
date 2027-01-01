import { describe, it, expect } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, fireEvent, render } from '../../utils';
import { DetailsHeader } from '../../../components/cluster/DetailsHeader';

describe('DetailsHeader', () => {
  it('renders the cluster name correctly', () => {
    render(<DetailsHeader name="test-cluster" />);
    expect(screen.getByText('test-cluster')).toBeInTheDocument();
    expect(screen.getByText('Cluster Detailed View')).toBeInTheDocument();
  });

  it('goes back to the page the user came from', () => {
    render(
      <Routes>
        <Route path="/dashboard" element={<p>Dashboard page</p>} />
        <Route
          path="/cluster/:name"
          element={<DetailsHeader name="test-cluster" />}
        />
      </Routes>,
      { initialEntries: ['/dashboard', '/cluster/test-cluster'] }
    );
    expect(screen.queryByText('Dashboard page')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));

    expect(screen.getByText('Dashboard page')).toBeInTheDocument();
  });
});
