import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface DetailsHeaderProps {
  name: string;
  /** What goes at the end of the row, across from the name. */
  children?: React.ReactNode;
}

export function DetailsHeader({ name, children }: DetailsHeaderProps) {
  const navigate = useNavigate();

  return (
    <div className="header-top">
      <button
        aria-label="Go back"
        onClick={() => navigate(-1)}
        className="back-button"
      >
        <ArrowLeft size={20} />
      </button>
      <div className="header-title-section">
        <h2>{name}</h2>
        <p>Cluster Detailed View</p>
      </div>
      {children}
    </div>
  );
}
