import { PagedQueryDto } from '../../common/pagination/paged-query.dto';

/**
 * search: artwork title, artist, tracking number, transfer code — and on the
 * seller side the buyer (name, e-mail) and the delivery contact/city.
 */
export class OrdersQueryDto extends PagedQueryDto {}
