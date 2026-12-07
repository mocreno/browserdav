import {Fragment} from 'react'

import {Link} from '@tanstack/react-router'

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import {type DavPath} from '@/lib/webdav'

import {folderSearch, ROOT_FOLDER_NAME} from './folder-route'

const linkClassName = 'inline-flex min-h-10 items-center wrap-anywhere'

/** Where the open folder is: every folder above it is a link. */
export function FolderBreadcrumb({path}: {path: DavPath}) {
  const levels = [ROOT_FOLDER_NAME, ...path]
  return (
    <Breadcrumb aria-label="Путь к папке">
      <BreadcrumbList>
        {levels.map((name, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a level's position is its identity: two levels may share a name
          <Fragment key={index}>
            {index > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem className="min-w-0">
              {index === levels.length - 1 ? (
                <BreadcrumbPage className={linkClassName}>
                  {name}
                </BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild className={linkClassName}>
                  <Link to="/" search={folderSearch(path.slice(0, index))}>
                    {name}
                  </Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
