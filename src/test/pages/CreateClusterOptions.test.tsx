import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, renderInApp, screen, waitFor, within } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { CreateCluster } from '../../pages/CreateCluster';
import { mockToast } from '../mocks/toast-mock';

const V1_31 = {
  image: 'kindest/node:v1.31.0',
  version: 'v1.31.0',
  size: '1.04GB',
};
const K3S = {
  image: 'rancher/k3s:v1.33.4-k3s1',
  version: 'v1.33.4-k3s1',
  size: '240MB',
};

let mockApi: ReturnType<typeof createMockElectronAPI>;

const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const button = (name: string) => screen.getByRole('button', { name });
const versions = () =>
  within(field('Kubernetes Version'))
    .getAllByRole('option')
    .map(({ textContent }) => textContent);

/** The form, with the node images of kind already read. */
async function open() {
  await renderInApp(<CreateCluster />, { api: mockApi });
  await screen.findByRole('option', { name: /v1\.31\.0/ });
  type('Cluster Name', 'demo');
}

/** Chooses the tool, and waits for the node images that it has. */
async function chooseTool(tool: string) {
  fireEvent.click(button(tool));
  await screen.findByRole('option', {
    name: tool === 'kind' ? /v1\.31\.0/ : /v1\.33\.4-k3s1/,
  });
}

/** Fills in a row of ports, the last one unless told which. */
function typePorts(hostPort: string, nodePort: string, row = -1) {
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getAllByLabelText(label).at(row)!, {
      target: { value },
    });
  change('Port of this computer', hostPort);
  change('Port of the cluster', nodePort);
}

/** Creates it, and gives back the options that were asked for. */
async function optionsSent() {
  fireEvent.click(button('Create Cluster'));
  await waitFor(() => expect(mockApi.createCluster).toHaveBeenCalled());
  return vi.mocked(mockApi.createCluster).mock.calls[0][2];
}

describe('the options of a new cluster', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi = createMockElectronAPI();
    vi.mocked(mockApi.getNodeImages).mockImplementation(async (provider) => ({
      success: true,
      data: provider === 'kind' ? [V1_31] : [K3S],
    }));
  });

  it('asks for nothing when no field is touched', async () => {
    await open();
    expect(field('Kubernetes Version')).toHaveDisplayValue('Default of kind');
    expect(field('Workers')).toHaveValue('0');
    await expect(optionsSent()).resolves.toEqual({});
  });

  it('says that created is not ready', async () => {
    await open();
    await optionsSent();
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(
        'Cluster "demo" created.',
        expect.objectContaining({
          description: expect.stringContaining('to be ready'),
        })
      )
    );
  });

  describe('the name', () => {
    it.each(['My-cluster', 'my_cluster', '-demo', 'a'.repeat(50)])(
      'says that kind does not take "%s"',
      async (name) => {
        await open();
        type('Cluster Name', name);
        expect(field('Cluster Name')).toBeInvalid();
        expect(field('Cluster Name')).toHaveAccessibleDescription(
          /^Lowercase letters, numbers, hyphens and dots, up to 49/
        );
        expect(button('Create Cluster')).toBeDisabled();
        fireEvent.submit(field('Cluster Name').closest('form')!);
        expect(mockApi.createCluster).not.toHaveBeenCalled();
      }
    );

    it('has the rule of the tool that is chosen', async () => {
      await open();
      type('Cluster Name', 'Demo');
      expect(field('Cluster Name')).toBeInvalid();
      await chooseTool('k3d');
      expect(field('Cluster Name')).toBeValid();
      expect(field('Cluster Name')).toHaveAccessibleDescription(/up to 32/);
    });
  });

  describe('the version', () => {
    it('can be one that is on this computer', async () => {
      await open();
      expect(versions()).toEqual([
        'Default of kind',
        'v1.31.0 (on this computer, 1.04GB)',
        'Another version...',
      ]);
      type('Kubernetes Version', V1_31.image);
      await expect(optionsSent()).resolves.toEqual({ version: V1_31.image });
    });

    it('can be typed, and says that it is downloaded', async () => {
      await open();
      type('Kubernetes Version', 'other');
      // Without one there is nothing to ask for.
      expect(field('Version or image')).toBeInvalid();
      expect(field('Version or image')).not.toHaveAttribute('aria-invalid');
      expect(screen.getByText(/kind downloads it.*1 GB/)).toBeInTheDocument();

      type('Version or image', '1.33');
      expect(field('Version or image')).toHaveAttribute('aria-invalid');
      expect(field('Version or image')).toHaveAccessibleDescription(
        /^A whole version, such as 1\.33\.4/
      );
      expect(button('Create Cluster')).toBeDisabled();

      type('Version or image', '   ');
      expect(button('Create Cluster')).toBeDisabled();

      type('Version or image', ' 1.33.4 ');
      expect(field('Version or image')).toBeValid();
      await expect(optionsSent()).resolves.toEqual({ version: '1.33.4' });
    });

    it.each([
      ['kind', 'https://hub.docker.com/r/kindest/node/tags'],
      ['k3d', 'https://hub.docker.com/r/rancher/k3s/tags'],
    ])('shows where the ones of %s are', async (provider, url) => {
      await open();
      await chooseTool(provider);
      type('Kubernetes Version', 'other');
      fireEvent.click(button('See the versions there are'));
      expect(mockApi.openExternal).toHaveBeenCalledWith(url);
    });

    it('does not take the one of kind to k3d', async () => {
      await open();
      type('Kubernetes Version', V1_31.image);
      await chooseTool('k3d');
      expect(versions()).toEqual([
        'Default of k3d',
        'v1.33.4-k3s1 (on this computer, 240MB)',
        'Another version...',
      ]);
      expect(field('Kubernetes Version')).toHaveValue('');
      await expect(optionsSent()).resolves.toEqual({});
    });

    it('refuses an image of the other tool that was typed', async () => {
      await open();
      type('Kubernetes Version', 'other');
      type('Version or image', V1_31.image);
      expect(button('Create Cluster')).toBeEnabled();
      await chooseTool('k3d');
      expect(field('Version or image')).toHaveAccessibleDescription(
        /node image of k3d with its tag/
      );
      expect(button('Create Cluster')).toBeDisabled();
    });

    it('leaves the default when the images cannot be read', async () => {
      vi.mocked(mockApi.getNodeImages).mockResolvedValue({
        success: false,
        error: 'no Docker',
      });
      await renderInApp(<CreateCluster />, { api: mockApi });
      await waitFor(() => expect(mockApi.getNodeImages).toHaveBeenCalled());
      expect(versions()).toEqual(['Default of kind', 'Another version...']);
      expect(mockToast.error).not.toHaveBeenCalled();
    });
  });

  it('has some workers', async () => {
    await open();
    expect(within(field('Workers')).getAllByRole('option')).toHaveLength(6);
    expect(field('Workers')).toHaveAccessibleDescription(
      /the first one, which only runs pods when it is alone\. Each worker/
    );
    await chooseTool('k3d');
    expect(field('Workers')).toHaveAccessibleDescription(
      /the first one, which runs pods too\. Each worker/
    );
    type('Workers', '2');
    await expect(optionsSent()).resolves.toEqual({ workers: 2 });
  });

  describe('the ports', () => {
    it('are pairs, only for this computer', async () => {
      await open();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      fireEvent.click(button('Add Port'));
      expect(field('Port of this computer')).toBeInvalid();
      typePorts('8080', '30080');
      fireEvent.click(button('Add Port'));
      typePorts('8443', '30443');
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(
        screen.getByText(/^Only this computer can open them/)
      ).toBeInTheDocument();

      await expect(optionsSent()).resolves.toEqual({
        ports: [
          { hostPort: 8080, nodePort: 30080 },
          { hostPort: 8443, nodePort: 30443 },
        ],
        openToNetwork: false,
      });
    });

    it('are open to the network when that is asked for, and it says so', async () => {
      await open();
      fireEvent.click(button('Add Port'));
      typePorts('8080', '30080');
      fireEvent.click(field('Let other computers use these ports'));
      expect(
        screen.getByText(/^Anybody on a network this computer joins/)
      ).toBeInTheDocument();
      await expect(optionsSent()).resolves.toMatchObject({
        openToNetwork: true,
      });
    });

    it('cannot have one of this computer twice', async () => {
      await open();
      // Two that are still empty are not the same one.
      fireEvent.click(button('Add Port'));
      fireEvent.click(button('Add Port'));
      expect(screen.queryByText(/is there twice/)).not.toBeInTheDocument();

      typePorts('8080', '30080', 0);
      typePorts('8080', '30081', 1);
      expect(
        screen.getByText('The port 8080 is there twice.')
      ).toBeInTheDocument();
      expect(button('Create Cluster')).toBeDisabled();

      fireEvent.click(
        screen.getAllByRole('button', { name: 'Remove port' })[0]
      );
      expect(field('Port of the cluster')).toHaveValue(30081);
      await expect(optionsSent()).resolves.toEqual({
        ports: [{ hostPort: 8080, nodePort: 30081 }],
        openToNetwork: false,
      });
    });
  });

  it('locks them while a cluster is created', async () => {
    vi.mocked(mockApi.createCluster).mockReturnValue(new Promise(() => {}));
    await open();
    fireEvent.click(button('Create Cluster'));
    await screen.findByRole('button', { name: 'Creating...' });
    expect(field('Kubernetes Version')).toBeDisabled();
    expect(field('Workers')).toBeDisabled();
    expect(button('Add Port')).toBeDisabled();
  });
});

describe('a configuration file for a new cluster', () => {
  const FILE = {
    token: 'token-of-the-file',
    name: 'shop.yaml',
    controlPlanes: 1,
    workers: 2,
    warnings: ['Other computers of your network can open port 80.'],
  };
  const section = () =>
    within(screen.getByRole('group', { name: 'Configuration File' }));

  const choose = (name = 'Choose File') => fireEvent.click(button(name));

  beforeEach(() => {
    vi.clearAllMocks();
    mockApi = createMockElectronAPI();
    vi.mocked(mockApi.getNodeImages).mockImplementation(async (provider) => ({
      success: true,
      data: provider === 'kind' ? [V1_31] : [K3S],
    }));
    vi.mocked(mockApi.chooseClusterConfigFile).mockResolvedValue({
      success: true,
      data: FILE,
    });
  });

  it('takes the place of the other fields, and only it is sent', async () => {
    await open();
    type('Workers', '3');
    fireEvent.click(button('Add Port'));
    choose();
    expect(await screen.findByText('shop.yaml')).toBeInTheDocument();
    expect(mockApi.chooseClusterConfigFile).toHaveBeenCalledWith('kind');
    expect(section().getByText('1 control plane, 2 workers')).toBeVisible();
    expect(section().getByRole('listitem')).toHaveTextContent(FILE.warnings[0]);
    for (const label of ['Kubernetes Version', 'Workers', 'Ports']) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    await expect(optionsSent()).resolves.toEqual({ configFile: FILE.token });
    expect(mockApi.createCluster).toHaveBeenCalledWith(
      'demo',
      'kind',
      expect.anything()
    );
  });

  it('does not mind what was wrong in the fields it hides', async () => {
    await open();
    type('Kubernetes Version', 'other');
    type('Version or image', 'new');
    for (const _ of [1, 2]) {
      fireEvent.click(button('Add Port'));
      typePorts('8080', '30080');
    }
    expect(button('Create Cluster')).toBeDisabled();
    choose();
    await screen.findByText('shop.yaml');
    expect(button('Create Cluster')).toBeEnabled();
  });

  it('leaves the fields as they were when it is removed', async () => {
    await open();
    type('Workers', '3');
    choose();
    await screen.findByText('shop.yaml');
    fireEvent.click(button('Remove file'));
    expect(screen.queryByText('shop.yaml')).not.toBeInTheDocument();
    await expect(optionsSent()).resolves.toEqual({ workers: 3 });
  });

  it('stays when the user looks for another one and cancels', async () => {
    await open();
    choose();
    await screen.findByText('shop.yaml');
    vi.mocked(mockApi.chooseClusterConfigFile).mockResolvedValue({
      success: true,
      data: null,
    });
    choose('Choose Another File');
    await waitFor(() =>
      expect(mockApi.chooseClusterConfigFile).toHaveBeenCalledTimes(2)
    );
    expect(screen.getByText('shop.yaml')).toBeInTheDocument();
  });

  it('has nothing to say of a file that is only ours', async () => {
    vi.mocked(mockApi.chooseClusterConfigFile).mockResolvedValue({
      success: true,
      data: { ...FILE, controlPlanes: 3, workers: 1, warnings: [] },
    });
    await open();
    choose();
    expect(
      await screen.findByText('3 control planes, 1 worker')
    ).toBeInTheDocument();
    expect(section().queryByRole('list')).not.toBeInTheDocument();
  });

  it('says why one cannot be used', async () => {
    vi.mocked(mockApi.chooseClusterConfigFile).mockResolvedValue({
      success: false,
      error: 'It is a configuration file of k3d, and kind is chosen',
    });
    await open();
    choose();
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'This file cannot be used',
        expect.objectContaining({
          description: expect.stringContaining('file of k3d'),
        })
      )
    );
    expect(field('Workers')).toBeInTheDocument();
  });

  it('is only for its tool, and each one has its own dialog', async () => {
    await open();
    choose();
    await screen.findByText('shop.yaml');
    fireEvent.click(button('k3d'));
    expect(screen.queryByText('shop.yaml')).not.toBeInTheDocument();
    expect(field('Workers')).toBeInTheDocument();
    fireEvent.click(button('kind'));
    expect(screen.getByText('shop.yaml')).toBeInTheDocument();
    fireEvent.click(button('k3d'));
    choose();
    await waitFor(() =>
      expect(mockApi.chooseClusterConfigFile).toHaveBeenLastCalledWith('k3d')
    );
  });
});
