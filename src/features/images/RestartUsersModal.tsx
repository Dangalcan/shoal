import { RotateCw } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button } from '../../components/ui';
import type { ImageUser } from './deploymentsUsing';

function UserList({ users }: { users: ImageUser[] }) {
  return (
    <ul className="load-image__users">
      {users.map(({ namespace, name }) => (
        <li key={`${namespace}/${name}`}>
          {namespace}/{name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Asks whether to restart the Deployments that use an image that was just
 * loaded: with the same name, their pods go on with the one they started with.
 */
export function RestartUsersModal({
  context,
  image,
  users,
  onRestart,
  onClose,
}: {
  context: string;
  image: string;
  users: ImageUser[];
  onRestart: (users: ImageUser[]) => void;
  onClose: () => void;
}) {
  const restartable = users.filter((user) => !user.asksRegistry);
  const others = users.filter((user) => user.asksRegistry);
  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title={
        restartable.length > 0 ? 'Restart Deployments?' : 'Image Not in Use'
      }
      subtitle={context}
      icon={<RotateCw size={20} />}
      className="load-image"
      maxWidth="560px"
      footer={
        restartable.length > 0 ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Not Now
            </Button>
            <Button variant="primary" onClick={() => onRestart(restartable)}>
              Restart {restartable.length}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {restartable.length > 0 && (
        <>
          <p>
            <code>{image}</code> is loaded. The pods of these Deployments keep
            the image they started with until they are restarted:
          </p>
          <UserList users={restartable} />
        </>
      )}
      {others.length > 0 && (
        <>
          <p>
            These ask a registry for <code>{image}</code> each time a pod starts
            (<code>imagePullPolicy: Always</code>), so they do not use the one
            that was loaded:
          </p>
          <UserList users={others} />
        </>
      )}
    </BaseModal>
  );
}
