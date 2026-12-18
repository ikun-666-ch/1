package cn.qinghe.campus.storage;

import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface FileMapper {
    @Insert("""
        INSERT INTO stored_files(id, owner_id, object_key, display_name, size_bytes, created_at, content_type, category)
        VALUES (#{file.id}, #{owner}, #{file.objectKey}, #{file.displayName}, #{file.sizeBytes}, #{file.createdAt},
                #{file.contentType}, #{file.category})
        """)
    int insert(@Param("owner") String owner, @Param("file") StoredFile file);

    @Select("""
        SELECT id, object_key AS objectKey, display_name AS displayName, size_bytes AS sizeBytes,
               created_at AS createdAt, content_type AS contentType, category
        FROM stored_files WHERE owner_id=#{owner} AND id=#{id}
        """)
    StoredFile owned(@Param("owner") String owner, @Param("id") String id);

    @Select("""
        <script>
        SELECT id, object_key AS objectKey, display_name AS displayName, size_bytes AS sizeBytes,
               created_at AS createdAt, content_type AS contentType, category
        FROM stored_files WHERE owner_id=#{owner}
        <if test="category != null and category != ''"> AND category=#{category} </if>
        ORDER BY created_at DESC, id DESC LIMIT #{limit} OFFSET #{offset}
        </script>
        """)
    List<StoredFile> pageOwned(@Param("owner") String owner, @Param("category") String category,
                               @Param("limit") int limit, @Param("offset") int offset);

    @Select("""
        <script>
        SELECT COUNT(*) FROM stored_files WHERE owner_id=#{owner}
        <if test="category != null and category != ''"> AND category=#{category} </if>
        </script>
        """)
    long countOwned(@Param("owner") String owner, @Param("category") String category);

    @Select("SELECT EXISTS(SELECT 1 FROM stored_files WHERE owner_id=#{owner} AND id=#{id})")
    boolean existsOwned(@Param("owner") String owner, @Param("id") String id);

    @Delete("DELETE FROM stored_files WHERE owner_id=#{owner} AND id=#{id}")
    int deleteOwned(@Param("owner") String owner, @Param("id") String id);
}
