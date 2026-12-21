import { Link } from '@tanstack/react-router';

/**
 * The way back from a sub-page of Services, such as "Services › Add GoToSocial".
 * A sub-page has no entry in the main navigation, so this says where you are.
 * Used at the top of the add page and the setup page of an app.
 *
 * @complexity O(1)
 */
export function ServicesBreadcrumb({
  /** The name of the page you are on. */
  current,
}: {
  current: string;
}) {
  return (
    <nav aria-label="Breadcrumb">
      <ol>
        <li>
          {/* With "exact", the router does not mark this link as the current page on a sub-page. */}
          <Link to="/services" activeOptions={{ exact: true }}>
            Services
          </Link>
        </li>
        <li aria-current="page">{current}</li>
      </ol>
    </nav>
  );
}
