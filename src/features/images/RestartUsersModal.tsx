import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button } from '../../components/ui';
import { RESTARTABLE } from './workloadsUsing';
import type { ImageUser } from './workloadsUsing';

/** Some of the workloads, under what is said of them. */
function UserList({
  users,
  children,
}: {
  users: ImageUser[];
  children: ReactNode;
}) {
  if (users.length === 0) return null;
  return (
    <>
      <p>{children}</p>
      <ul className="load-image__users">
        {users.map(({ type, namespace, name }) => (
          <li key={`${type}/${namespace}/${name}`}>
            {RESTARTABLE[type]} {namespace}/{name}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Asks whether to restart the workloads that use an image that was just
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
  const those = (keepsOld: ImageUser['keepsOld']) =>
    users.filter((user) => user.keepsOld === keepsOld);
  const restartable = those(null);
  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title={restartable.length > 0 ? 'Restart Workloads?' : 'Image Not in Use'}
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
      <UserList users={restartable}>
        <code>{image}</code> is loaded. The pods of these keep the image they
        started with until they are restarted:
      </UserList>
      <UserList users={those('on-delete')}>
        A restart does not replace the pods of these (
        <code>updateStrategy: OnDelete</code>). Delete their pods to use the
        image that was loaded:
      </UserList>
      <UserList users={those('asks-registry')}>
        These ask a registry for <code>{image}</code> each time a pod starts (
        <code>imagePullPolicy: Always</code>), so they do not use the one that
        was loaded:
      </UserList>
    </BaseModal>
  );
}
