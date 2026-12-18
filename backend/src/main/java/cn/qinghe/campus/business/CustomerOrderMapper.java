package cn.qinghe.campus.business;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface CustomerOrderMapper {
    long countOwned(@Param("ownerId") String ownerId, @Param("filter") String filter);

    List<CustomerOrderItem> pageOwned(@Param("ownerId") String ownerId, @Param("filter") String filter,
                                      @Param("limit") int limit, @Param("offset") int offset);
}
