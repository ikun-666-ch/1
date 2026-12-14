package cn.qinghe.campus.storage;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface FileMapper {
    @Insert("""
        INSERT INTO stored_files(id, owner_id, object_key, display_name, size_bytes, created_at)
        VALUES (#{file.id}, #{owner}, #{file.objectKey}, #{file.displayName}, #{file.sizeBytes}, #{file.createdAt})
        """)
    int insert(@Param("owner") String owner, @Param("file") StoredFile file);

    @Select("""
        SELECT id, object_key, display_name, size_bytes, created_at
        FROM stored_files WHERE owner_id=#{owner} AND id=#{id}
        """)
    StoredFile owned(@Param("owner") String owner, @Param("id") String id);
}
